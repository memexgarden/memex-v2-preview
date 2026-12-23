import { Logic } from "@app/common/features/core/logic/logic";
import { Effect } from "effect";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  getMemexAction,
  getMemexActionByBinding,
} from "@app/common/features/core/utils/agent-actions/agent-action-discovery";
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
import { isMcpReadRequest } from "../utils/mcp-read-requests";
import { registerMemexApp } from "../utils/register-memex-app";
import { registerMcpToolsFromCatalog } from "../utils/register-tools-from-catalog";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import type { McpServerLogicInterface } from "../types";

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

function getRequiredMcpScopeForTool(
  toolName?: string,
  actionId?: string,
): string | null {
  if (toolName === "open_memex" || toolName === "search_memex_mentions") {
    return "api:read";
  }

  if ((toolName === "read_action" || toolName === "write_action") && actionId) {
    try {
      const action = getMemexAction(actionId as never);
      return action.bindings.mcp ? (action.requiredScopes[0] ?? null) : null;
    } catch {
      return null;
    }
  }

  if (toolName === "read_action" || toolName === "write_action") {
    return null;
  }

  const registeredAction = getMemexActionByBinding({
    surface: "mcp",
    name: toolName ?? "",
  });
  return registeredAction?.requiredScopes[0] ?? null;
}

function extractMcpToolCallInfo(parsedBody: unknown): {
  isToolCall: boolean;
  toolName?: string;
  actionId?: string;
} {
  const requests = Array.isArray(parsedBody) ? parsedBody : [parsedBody];

  for (const request of requests) {
    if (!request || typeof request !== "object") {
      continue;
    }

    const record = request as {
      method?: unknown;
      params?: {
        name?: unknown;
        arguments?: { actionId?: unknown };
      };
    };

    if (record.method === "tools/call") {
      return {
        isToolCall: true,
        toolName:
          typeof record.params?.name === "string"
            ? record.params.name
            : undefined,
        actionId:
          typeof record.params?.arguments?.actionId === "string"
            ? record.params.arguments.actionId
            : undefined,
      };
    }
  }

  return { isToolCall: false };
}

function chargeMcpApiRequestEffect(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  parsedBody: unknown;
  authType?: "session" | "oauth" | "apiKey" | "runtime";
  grantedScopes?: string[] | null;
}): Effect.Effect<Response | null, unknown> {
  return Effect.gen(function* () {
    const toolCallInfo = extractMcpToolCallInfo(params.parsedBody);
    if (!toolCallInfo.isToolCall) {
      return null;
    }

    const requiredScope = getRequiredMcpScopeForTool(
      toolCallInfo.toolName,
      toolCallInfo.actionId,
    );

    // Buying credits must work when the balance is empty.
    if (
      requiredScope == null ||
      (toolCallInfo.toolName === "write_action" &&
        toolCallInfo.actionId === "billing.checkout")
    ) {
      return null;
    }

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
            toolName: toolCallInfo.toolName,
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

type AcceptedMcpRequest = {
  authentication: Exclude<
    Awaited<ReturnType<typeof ensureAuthenticatedMcpUser>>,
    Response
  >;
  sourceProtocolVersion: Exclude<
    ReturnType<typeof resolveSourceProtocolVersion>,
    Response
  >;
  parsedBody: unknown;
};

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** Answers the OAuth routes, or signs in the caller of a protocol request. */
function acceptMcpRequestEffect(
  payload: unknown,
  deps: FunctionHandlerDeps,
  request: Request,
): Effect.Effect<Response | AcceptedMcpRequest, unknown> {
  return Effect.gen(function* () {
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

      return yield* attempt(() =>
        handleDynamicClientRegistration(request, deps),
      );
    }

    if (isAuthorizeRequest(request)) {
      if (request.method !== "GET") {
        return new Response("Method Not Allowed", { status: 405 });
      }

      return yield* attempt(() => handleAuthorizationRequest(request, deps));
    }

    if (isAuthorizeDenyRequest(request)) {
      if (request.method !== "GET") {
        return new Response("Method Not Allowed", { status: 405 });
      }

      return yield* attempt(() =>
        handleAuthorizationRequest(request, deps, "denied"),
      );
    }

    if (isAuthorizeClientRequest(request)) {
      if (request.method !== "GET") {
        return new Response("Method Not Allowed", { status: 405 });
      }

      return yield* attempt(() =>
        handleAuthorizationClientLookup(request, deps),
      );
    }

    if (isAuthorizeCompleteRequest(request)) {
      if (request.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405 });
      }

      return yield* attempt(() => handleAuthorizationComplete(request, deps));
    }

    if (isTokenRequest(request)) {
      if (request.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405 });
      }

      return yield* attempt(() => handleTokenExchange(request, deps));
    }

    if (isRevokeRequest(request)) {
      if (request.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405 });
      }

      return yield* attempt(() => handleTokenRevocation(request, deps));
    }

    if (!isMcpResourceRequest(request)) {
      return new Response("Not Found", { status: 404 });
    }

    const authContext = buildMcpAuthContext(request);
    const authentication = yield* attempt(() =>
      ensureAuthenticatedMcpUser(request, deps, authContext),
    );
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

    const parsedBody: unknown =
      request.method === "POST"
        ? yield* attempt(() => request.json()).pipe(
            Effect.catch(() =>
              Effect.succeed(typeof payload === "object" ? payload : {}),
            ),
          )
        : payload;
    return { authentication, sourceProtocolVersion, parsedBody };
  });
}

function answerMcpRequestEffect({
  accepted: { authentication, sourceProtocolVersion, parsedBody },
  deps,
  request,
  isRead,
}: {
  accepted: AcceptedMcpRequest;
  deps: FunctionHandlerDeps;
  request: Request;
  isRead: boolean;
}): Effect.Effect<Response, unknown> {
  return Effect.gen(function* () {
    const readSignal = isRead ? request.signal : undefined;
    const userDeps: FunctionHandlerDeps = {
      ...deps,
      // An accepted write must not see the disconnect of its caller.
      request: isRead
        ? request
        : new Request(request.url, {
            method: request.method,
            headers: request.headers,
          }),
      userId: authentication.userId,
      invokeRegisteredFunction: deps.invokeRegisteredFunction
        ? (name, input, options) =>
            deps.invokeRegisteredFunction!(name, input, {
              ...options,
              signal: options?.signal ?? readSignal,
              userId: options?.userId ?? authentication.userId,
            })
        : undefined,
    };
    const context = {
      userDeps,
      enforceScopes:
        authentication.authType === "oauth" ||
        authentication.authType === "runtime",
      grantedScopes: authentication.grantedScopes ?? undefined,
      authType: authentication.authType,
    };

    const server = new McpServer(MEMEX_MCP_SERVER_INFO, {
      instructions: MEMEX_MCP_SERVER_INSTRUCTIONS,
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    registerMcpToolsFromCatalog(server, {
      ...context,
      oauthClientId: authentication.clientId,
      runtimeExecutionId: authentication.runtimeExecutionId,
      sourceProtocolVersion,
    });
    registerMemexApp(server, context);

    return yield* Effect.gen(function* () {
      const creditError = yield* chargeMcpApiRequestEffect({
        deps: userDeps,
        userId: authentication.userId,
        parsedBody,
        authType: authentication.authType,
        grantedScopes: authentication.grantedScopes,
      }).pipe(Effect.uninterruptible);
      if (creditError) return creditError;

      yield* attempt(() => server.connect(transport));
      return yield* attempt(() =>
        transport.handleRequest(request, { parsedBody }),
      );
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
      // Only a released read closes here. A GET stream outlives this handler.
      Effect.onInterrupt(() => Effect.promise(() => server.close())),
    );
  });
}

/** Keeps HTTP handler composition thin while owning the MCP request workflow. */
export class McpServerLogic
  extends Logic<FunctionHandlerDeps, Record<string, never>>
  implements McpServerLogicInterface
{
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  execute = (payload: unknown): Effect.Effect<Response, unknown> => {
    const { deps } = this;
    const { request } = deps;
    if (!request) return Effect.fail(new Error("Missing request object"));

    // Rule W: sign-in, OAuth grants and tool writes finish after a disconnect.
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const accepted = yield* acceptMcpRequestEffect(payload, deps, request);
        if (accepted instanceof Response) return accepted;

        const isRead = isMcpReadRequest(
          accepted.parsedBody,
          deps.mcpRuntimeWorkflow.isReadAction,
        );
        const answer = answerMcpRequestEffect({
          accepted,
          deps,
          request,
          isRead,
        });
        return yield* isRead ? restore(answer) : answer;
      }),
    );
  };
}
