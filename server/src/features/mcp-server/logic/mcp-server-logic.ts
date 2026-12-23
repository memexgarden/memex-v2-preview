import { Logic } from "@app/common/features/core/logic/logic";
import { Effect } from "effect";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { MEMEX_MCP_SERVER_INSTRUCTIONS } from "@app/common/features/core/utils/agent-actions/agent-action-mcp-runtime-tools";
import { MEMEX_MCP_SERVER_INFO } from "@app/common/features/agent-actions/types";
import {
  AI_RUNTIME_SOURCE_PROTOCOL_HEADER,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from "@app/common/features/ai-runtime/types";
import { USAGE_LIST_PRICE_MICROS } from "@app/common/features/usage-pricing/types";
import { BILLING_PLAN_CATALOG } from "@app/common/features/core/utils/billing/billing-plan-catalog";
import { isCreditPackPlanId } from "@app/common/features/entitlements/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  buildApiAuthContext,
  buildMcpAuthContext,
  ensureAuthenticatedMcpUser,
} from "../utils/oauth";
import {
  handleAuthorizationClientLookup,
  handleAuthorizationRequest,
} from "../utils/oauth-authorization-request";
import { handleDynamicClientRegistration } from "../utils/oauth-client-registration";
import {
  handleAuthorizationServerMetadata,
  handleProtectedResourceMetadata,
  isProtectedResourceMetadataRequest,
  resolveProtectedResourceMetadataContext,
} from "../utils/oauth-discovery";
import {
  handleAuthorizationComplete,
  handleTokenExchange,
} from "../utils/oauth-grants";
import {
  isAuthorizationServerMetadataRequest,
  isAuthorizeClientRequest,
  isAuthorizeCompleteRequest,
  isAuthorizeDenyRequest,
  isAuthorizeRequest,
  isMcpResourceRequest,
  isRegistrationRequest,
  isRevokeRequest,
  isTokenRequest,
} from "../utils/oauth-request-paths";
import { handleTokenRevocation } from "../utils/oauth-token-revocation";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getChargedMcpToolCall } from "../utils/mcp-charged-call";
import { registerMemexApp } from "../utils/register-memex-app";
import { registerMcpToolsFromCatalog } from "../utils/register-tools-from-catalog";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";

const MCP_INSUFFICIENT_CREDITS_ERROR =
  "Insufficient Usage balance for API request. Please top up.";

const SMALLEST_CREDIT_PACK = BILLING_PLAN_CATALOG.filter((plan) =>
  isCreditPackPlanId(plan.id),
).reduce((smallest, plan) => (plan.amount < smallest.amount ? plan : smallest));

/** The payment link of the smallest credit pack, sent with the 402. It calls no Stripe API. */
function createInsufficientCreditsPaymentLinkEffect(
  deps: FunctionHandlerDeps,
  userId: string,
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const result = yield* Effect.tryPromise({
      try: () =>
        deps.checkoutWorkflow.checkout({
          userId,
          payload: { planId: SMALLEST_CREDIT_PACK.id },
          isSignedInSession: false,
        }),
      catch: (error) => error,
    });
    if (result.status !== "payment_link") {
      return yield* Effect.fail(
        new Error(`Unexpected checkout status ${result.status}`),
      );
    }
    return result.checkoutUrl;
  }).pipe(
    Effect.catch((error) =>
      Effect.tryPromise({
        try: () =>
          captureBackendSentryException(error, {
            context: "mcp-server:insufficient-credits-payment-link",
            extras: { userId },
          }),
        catch: (captureError) => captureError,
      }).pipe(Effect.as(null)),
    ),
  );
}

function resolveSourceProtocolVersion(
  request: Request,
  authType: string,
):
  | typeof AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION
  | undefined
  | Response {
  const headerValue = request.headers.get(AI_RUNTIME_SOURCE_PROTOCOL_HEADER);
  if (headerValue == null) {
    return undefined;
  }
  if (
    headerValue.trim() !==
    String(AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION)
  ) {
    return new Response(
      JSON.stringify({
        error: "Unsupported Memex source protocol version",
      }),
      {
        status: 400,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
  if (authType !== "runtime") {
    return new Response(
      JSON.stringify({
        error: "Memex source protocol requires runtime authentication",
      }),
      {
        status: 403,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
  return AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION;
}

function chargeMcpApiRequestEffect(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  parsedBody: unknown;
  authType?: "session" | "oauth" | "apiKey" | "runtime";
  grantedScopes?: string[] | null;
}): Effect.Effect<Response | null, unknown> {
  return Effect.gen(function* () {
    const chargedCall = getChargedMcpToolCall(params.parsedBody);
    if (!chargedCall) {
      return null;
    }
    const { requiredScope } = chargedCall;

    if (
      params.authType === "oauth" &&
      !params.grantedScopes?.includes(requiredScope)
    ) {
      return null;
    }

    return yield* Effect.tryPromise({
      try: () =>
        params.deps.mcpRuntimeWorkflow.chargeUsageBalance({
          userId: params.userId,
          usageMicros: USAGE_LIST_PRICE_MICROS.API_PER_REQUEST,
          action: "mcp_api_request",
          details: {
            source: "mcp-server",
            toolName: chargedCall.toolName,
          },
        }),
      catch: (error) => error,
    }).pipe(
      Effect.as<Response | null>(null),
      Effect.catch(() =>
        createInsufficientCreditsPaymentLinkEffect(
          params.deps,
          params.userId,
        ).pipe(
          Effect.map(
            (checkoutUrl) =>
              new Response(
                JSON.stringify({
                  error: MCP_INSUFFICIENT_CREDITS_ERROR,
                  ...(checkoutUrl
                    ? {
                        planId: SMALLEST_CREDIT_PACK.id,
                        checkoutUrl,
                      }
                    : {}),
                }),
                {
                  status: 402,
                  headers: {
                    "Content-Type": "application/json",
                  },
                },
              ),
          ),
        ),
      ),
    );
  });
}

/** Answers every request that is not for the MCP resource itself. */
function routeAuthorizationRequest(
  request: Request,
  deps: FunctionHandlerDeps,
): Response | Promise<Response> | undefined {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }

  if (isProtectedResourceMetadataRequest(request)) {
    const metadataContext =
      resolveProtectedResourceMetadataContext(request) ??
      buildApiAuthContext(request);
    return handleProtectedResourceMetadata(metadataContext);
  }

  if (isAuthorizationServerMetadataRequest(request)) {
    return handleAuthorizationServerMetadata(buildApiAuthContext(request));
  }

  if (isRegistrationRequest(request)) {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    return handleDynamicClientRegistration(request, deps);
  }

  if (isAuthorizeRequest(request)) {
    if (request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    return handleAuthorizationRequest(request, deps);
  }

  if (isAuthorizeDenyRequest(request)) {
    if (request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    return handleAuthorizationRequest(request, deps, "denied");
  }

  if (isAuthorizeClientRequest(request)) {
    if (request.method !== "GET") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    return handleAuthorizationClientLookup(request, deps);
  }

  if (isAuthorizeCompleteRequest(request)) {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    return handleAuthorizationComplete(request, deps);
  }

  if (isTokenRequest(request)) {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    return handleTokenExchange(request, deps);
  }

  if (isRevokeRequest(request)) {
    if (request.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    return handleTokenRevocation(request, deps);
  }

  return isMcpResourceRequest(request)
    ? undefined
    : new Response("Not Found", { status: 404 });
}

function executeMcpServer(
  payload: unknown,
  deps: FunctionHandlerDeps,
): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const { request } = deps;
    if (!request) {
      return yield* Effect.fail(new Error("Missing request object"));
    }
    const routed = yield* Effect.tryPromise({
      try: async () => routeAuthorizationRequest(request, deps),
      catch: (error) => error,
    });
    if (routed) {
      return routed;
    }

    const authentication = yield* Effect.tryPromise({
      try: () =>
        ensureAuthenticatedMcpUser(request, deps, buildMcpAuthContext(request)),
      catch: (error) => error,
    });
    if (authentication instanceof Response) {
      return authentication;
    }
    // MCP authenticates here instead of using the function dispatcher's session.
    yield* Effect.try({
      try: () => assertUserCanWrite(authentication.userId),
      catch: (error) => error,
    });
    const sourceProtocolVersion = resolveSourceProtocolVersion(
      request,
      authentication.authType,
    );
    if (sourceProtocolVersion instanceof Response) {
      return sourceProtocolVersion;
    }

    const userDeps: FunctionHandlerDeps = {
      ...deps,
      userId: authentication.userId,
      invokeRegisteredFunction: deps.invokeRegisteredFunction
        ? (name, input, options) =>
            deps.invokeRegisteredFunction!(name, input, {
              ...options,
              userId: options?.userId ?? authentication.userId,
            })
        : undefined,
    };
    const server = new McpServer(MEMEX_MCP_SERVER_INFO, {
      instructions: MEMEX_MCP_SERVER_INSTRUCTIONS,
    });
    const access = {
      userDeps,
      enforceScopes:
        authentication.authType === "oauth" ||
        authentication.authType === "runtime",
      grantedScopes: authentication.grantedScopes ?? undefined,
      authType: authentication.authType,
    };
    yield* registerMcpToolsFromCatalog(server, {
      ...access,
      oauthClientId: authentication.clientId,
      runtimeExecutionId: authentication.runtimeExecutionId,
      sourceProtocolVersion,
    });
    registerMemexApp(server, access);

    return yield* answerMcpRequest({
      payload,
      request,
      server,
      userDeps,
      userId: authentication.userId,
      authType: authentication.authType,
      grantedScopes: authentication.grantedScopes,
    });
  });
}

function answerMcpRequest(params: {
  payload: unknown;
  request: Request;
  server: McpServer;
  userDeps: FunctionHandlerDeps;
  userId: string;
  authType: "session" | "oauth" | "apiKey" | "runtime";
  grantedScopes?: string[] | null;
}): Effect.Effect<Response> {
  const { payload, request, server, userDeps } = params;
  return Effect.gen(function* () {
    const parsedBody =
      request.method === "POST"
        ? yield* Effect.tryPromise({
            try: (): Promise<unknown> => request.json(),
            catch: (error) => error,
          }).pipe(
            Effect.catch(() =>
              Effect.succeed(typeof payload === "object" ? payload : {}),
            ),
          )
        : payload;

    const creditError = yield* chargeMcpApiRequestEffect({
      deps: userDeps,
      userId: params.userId,
      parsedBody,
      authType: params.authType,
      grantedScopes: params.grantedScopes,
    });
    if (creditError) {
      return creditError;
    }

    return yield* Effect.tryPromise({
      try: async () => {
        const transport = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        await server.connect(transport);
        return transport.handleRequest(request, { parsedBody });
      },
      catch: (error) => error,
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        userDeps.services.logger.error("MCP request failed", { error });
        return new Response(
          JSON.stringify({ error: "Internal Server Error" }),
          {
            status: 500,
            headers: { "Content-Type": "application/json" },
          },
        );
      }),
    ),
  );
}

/** Keeps HTTP handler composition thin while owning the MCP request workflow. */
export class McpServerLogic extends Logic<
  FunctionHandlerDeps,
  Record<string, never>
> {
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  execute = (payload: unknown): Promise<Response> =>
    runBoundaryEffect(executeMcpServer(payload, this.deps));
}
