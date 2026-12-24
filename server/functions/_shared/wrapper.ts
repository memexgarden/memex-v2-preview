import { backendLogger } from "~/features/core/live/backend-logger.ts";
import { invokeHostedFunction } from "~/features/core/live/internal-invoke.ts";
import { constantTimeEquals } from "./constant-time-equals.ts";
import { handleCors, withCors } from "./cors.ts";
import type { WrapperOptions } from "./wrapper-options.ts";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createRoutedDatabaseClient } from "~/features/self-hosting/runtime/database-client.ts";
import { createObjectStorageAccess } from "~/features/core/live/object-storage.ts";
import type { Database as EdgeDatabase } from "@app/common/features/core/database/database.types.ts";
import { createRuntimeConfig } from "@app/common/features/core/utils/runtime-config.ts";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types.ts";
import { AI_PROVIDER_GATEWAY_HEADERS } from "@app/common/features/entitlements/types.ts";
import {
  BACKGROUND_WORKER_USER_ID_HEADER,
  backgroundWorkerFunctionNames,
  backgroundWorkerServiceAuth,
} from "~/features/core/utils/background-worker-service-auth.ts";
import { getEnv } from "~/features/core/utils/env.ts";
import { isRequestDisconnectError } from "~/features/core/utils/boundary-effect.ts";
import {
  runFunctionHandler,
  shouldCancelHandlerOnDisconnect,
  type FunctionHandlerReturn,
} from "~/features/core/handlers/handler-effect.ts";
import { readFunctionInput } from "~/features/core/handlers/function-input.ts";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types.ts";
import {
  bindSearchHandlerWorkflows,
  createBackendWorkflows,
} from "~/features/core/live/workflows.ts";
import { resolvePdfSourceStorageBucket } from "~/features/page-interactions/utils/resolve-pdf-source-storage-bucket.ts";
import type { EdgeStorageModules } from "./storage.ts";
import type { EdgeBuildMeta, EdgeServicesModules } from "./services.ts";
import {
  attachForwardedFixtureHeaders,
  getForwardedFixtureHeaders,
  MEMEX_TEST_FIXTURE_BUNDLE_HEADER,
  resolveFixtureBundleId,
} from "./test-fixtures/headers.ts";
import { getApiUrl, isEmulator } from "./wrapper-helpers";

const pdfSourceStorageBucket = resolvePdfSourceStorageBucket();

export type { WrapperOptions } from "./wrapper-options.ts";

export type WrapperDeps = Omit<FunctionHandlerDeps, "storage"> & {
  storage: EdgeStorageModules;
};

export type EdgeHandler<Input = unknown, Output = unknown> = (
  input: Input,
  deps: WrapperDeps,
) => FunctionHandlerReturn<Output>;

function hasConfiguredServiceAuth(
  request: Request,
  serviceAuth: WrapperOptions["serviceAuth"],
): boolean {
  const expectedToken =
    serviceAuth?.envVar === "MEMEX_SERVICE_ROLE_KEY"
      ? getServiceRoleKey().trim()
      : serviceAuth?.envVar
        ? process.env[serviceAuth.envVar]?.trim()
        : "";
  if (!expectedToken) {
    return false;
  }

  const headerName = serviceAuth?.headerName?.trim();
  const candidateToken = headerName
    ? request.headers.get(headerName)?.trim()
    : null;

  return constantTimeEquals(expectedToken, candidateToken);
}

function getServiceAuthUserId(
  request: Request,
  serviceAuth: WrapperOptions["serviceAuth"],
): string | null {
  const headerName =
    serviceAuth?.userIdHeader?.trim() ||
    (serviceAuth?.envVar === backgroundWorkerServiceAuth.envVar
      ? BACKGROUND_WORKER_USER_ID_HEADER
      : null);
  const userId = headerName ? request.headers.get(headerName)?.trim() : null;

  return userId || null;
}

type CreateEdgeServices = (options?: {
  fixtureBundleId?: string | null;
  db?: SupabaseClient<EdgeDatabase>;
}) => Promise<EdgeServicesModules>;

const edgeRuntimeDepsByFixture = new Map<
  string | null,
  ReturnType<typeof createEdgeRuntimeDeps>
>();

function getPublishableKey(): string {
  return (
    process.env.MEMEX_ANON_KEY ??
    process.env.LOCAL_ANON_KEY ??
    process.env.ANON_KEY ??
    ""
  );
}

export function getServiceRoleKey(): string {
  return process.env.MEMEX_SERVICE_ROLE_KEY ?? "";
}

function getForwardedFunctionInvokeHeaders(params: {
  request: Request;
  functionName: string;
  userId?: string | null;
  serviceAuth?: WrapperOptions["serviceAuth"];
}): Record<string, string> {
  const headers: Record<string, string> = {};
  const forwardedHeaderNames = [
    "authorization",
    "x-memex-key",
    "x-api-key",
    "x-user-id",
    params.serviceAuth?.headerName,
    params.serviceAuth?.userIdHeader,
    AI_PROVIDER_GATEWAY_HEADERS.billingScope,
    AI_PROVIDER_GATEWAY_HEADERS.aiMode,
    AI_PROVIDER_GATEWAY_HEADERS.modelId,
    AI_PROVIDER_GATEWAY_HEADERS.fundingSource,
    AI_PROVIDER_GATEWAY_HEADERS.processingJobId,
  ].filter((headerName): headerName is string => Boolean(headerName));
  if ((import.meta as EdgeBuildMeta).requestFixtures !== false) {
    forwardedHeaderNames.push("x-memex-test-fixture-bundle");
  }

  for (const headerName of forwardedHeaderNames) {
    const value = params.request.headers.get(headerName);
    if (value) {
      headers[headerName] = value;
    }
  }

  if (!headers.authorization) {
    headers.authorization = "";
  }

  const acceptsAgentRuntimeServiceAuth = new Set([
    "ensure-shared-library-entry-link",
    "execute-action",
    "get-agent-reference-context",
    "get-content-entities",
    "save-content-by-url",
    "search-content",
    "update-shared-library-entry-link-permission",
  ]).has(params.functionName);
  if (acceptsAgentRuntimeServiceAuth && params.userId) {
    const internalToken = process.env.AGENT_RUNTIME_INTERNAL_TOKEN?.trim();
    if (!internalToken) {
      throw new Error(
        `AGENT_RUNTIME_INTERNAL_TOKEN is required to invoke ${params.functionName}`,
      );
    }
    headers.authorization = "";
    headers["x-agent-service-token"] = internalToken;
    headers["x-memex-user-id"] = params.userId;
    if (!headers[AI_PROVIDER_GATEWAY_HEADERS.billingScope]) {
      headers[AI_PROVIDER_GATEWAY_HEADERS.billingScope] = "user_action";
      headers[AI_PROVIDER_GATEWAY_HEADERS.aiMode] = "auto";
    }
  }

  // Forward the configured region header on internal search requests.
  // Function routing uses the registered tier.
  const searchFunctionRegion = process.env.SEARCH_FUNCTION_REGION?.trim();
  if (searchFunctionRegion && params.functionName === "search-content") {
    headers["x-region"] = searchFunctionRegion;
  }

  if (backgroundWorkerFunctionNames.has(params.functionName)) {
    const workerToken = process.env[backgroundWorkerServiceAuth.envVar]?.trim();
    if (!workerToken) {
      throw new Error(
        `${backgroundWorkerServiceAuth.envVar} is required to invoke ${params.functionName}`,
      );
    }
    headers[backgroundWorkerServiceAuth.headerName] = workerToken;
    if (params.userId) {
      headers[BACKGROUND_WORKER_USER_ID_HEADER] = params.userId;
    }
  }

  return headers;
}

function isTestMode(): boolean {
  return process.env.MEMEX_FUNCTIONS_TEST_MODE?.toLowerCase() === "true";
}

function allowTestFixtures(): boolean {
  return isEmulator() || isTestMode();
}

export function createDatabaseClient() {
  const url = getApiUrl();
  const key = getServiceRoleKey();
  if (!url || !key) {
    throw new Error("Missing MEMEX_API_URL or scoped MEMEX_SERVICE_ROLE_KEY");
  }
  return createRoutedDatabaseClient({ logger: backendLogger, fetch, key });
}

function createEdgeRuntimeDeps({
  fixtureBundleId,
  createEdgeStorage,
  createServices,
  useSharedImageUploads,
  db = createDatabaseClient(),
}: {
  fixtureBundleId: string | null;
  createEdgeStorage: typeof import("./storage.ts").createEdgeStorage;
  createServices: CreateEdgeServices;
  useSharedImageUploads: boolean;
  db?: SupabaseClient<EdgeDatabase>;
}) {
  if (useSharedImageUploads && fixtureBundleId) {
    attachForwardedFixtureHeaders(db, {
      [MEMEX_TEST_FIXTURE_BUNDLE_HEADER]: fixtureBundleId,
    });
  }
  const apiUrl = getApiUrl().replace(/\/$/, "");
  const emulator = isEmulator();
  const publicOrigin = process.env.MEMEX_PUBLIC_ORIGIN?.trim().replace(
    /\/+$/,
    "",
  );
  const runtimeConfig = createRuntimeConfig({
    environment: {
      useEmulator: emulator,
      mode: process.env.MODE,
      publicOrigin:
        publicOrigin || (emulator ? undefined : HOSTED_MEMEX_PUBLIC_ORIGIN),
      apiUrl,
      nodeEnv: process.env.NODE_ENV,
    },
    localPublicImageFunctionBaseUrl: apiUrl,
  });
  const getServerTimestamp = () => Date.now();
  const objects = createObjectStorageAccess({ logger: backendLogger, fetch });
  const createStorage = (client: SupabaseClient<EdgeDatabase>) =>
    createEdgeStorage(client, objects, getServerTimestamp);
  const storage = createStorage(db);

  return createServices({ fixtureBundleId, db }).then((edgeServices) => {
    const services = { ...edgeServices, runtimeConfig };
    return {
      apiUrl,
      createStorage,
      getServerTimestamp,
      services,
      workflows: createBackendWorkflows({
        db,
        storage,
        services,
        getServerTimestamp,
        pdfSourceStorageBucket,
        railwayWebhookSecret: getEnv("RAILWAY_WEBHOOK_SECRET").trim(),
        imageUploadStorage: useSharedImageUploads
          ? createStorage(createDatabaseClient()).images
          : undefined,
      }),
    };
  });
}

export function createFunctionHandler<Input = unknown, Output = unknown>(
  options: WrapperOptions,
  fn: EdgeHandler<Input, Output>,
  overrides?: {
    createServices?: CreateEdgeServices;
  },
) {
  return async (request: Request): Promise<Response> => {
    const corsResult = handleCors(request, options);
    if (corsResult instanceof Response) return corsResult;
    const { corsHeaders } = corsResult;

    if (request.method === "GET") {
      const url = new URL(request.url);
      if (url.pathname === "/" && url.searchParams.size === 0) {
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        });
      }
    }

    if (
      options.serviceAuth &&
      !options.requiresAuth &&
      !options.anonymousAccessAllowed &&
      !hasConfiguredServiceAuth(request, options.serviceAuth)
    ) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      });
    }

    try {
      const db = createDatabaseClient();
      let fixtureBundleId: string | null = null;
      if ((import.meta as EdgeBuildMeta).requestFixtures !== false) {
        const allowFixtures = allowTestFixtures();
        fixtureBundleId = resolveFixtureBundleId({
          request,
          allowFixtures,
        });
        attachForwardedFixtureHeaders(
          db,
          getForwardedFixtureHeaders({ request, allowFixtures }),
        );
      }
      const [{ createEdgeStorage }, servicesModule] = await Promise.all([
        import("./storage.ts"),
        overrides?.createServices == null
          ? import("./services.ts")
          : Promise.resolve(null),
      ]);
      const createServices = overrides?.createServices;
      let runtimeDeps = createServices
        ? createEdgeRuntimeDeps({
            fixtureBundleId,
            createEdgeStorage,
            createServices,
            useSharedImageUploads: false,
            db,
          })
        : edgeRuntimeDepsByFixture.get(fixtureBundleId);
      if (!runtimeDeps) {
        runtimeDeps = createEdgeRuntimeDeps({
          fixtureBundleId,
          createEdgeStorage,
          createServices: servicesModule!.createEdgeServices,
          useSharedImageUploads: true,
        });
        runtimeDeps = runtimeDeps.catch((error: unknown) => {
          edgeRuntimeDepsByFixture.delete(fixtureBundleId);
          throw error;
        });
        edgeRuntimeDepsByFixture.set(fixtureBundleId, runtimeDeps);
      }
      const { apiUrl, createStorage, getServerTimestamp, services, workflows } =
        await runtimeDeps;
      let userId: string | null = null;
      let authClaims: Record<string, unknown> | null = null;
      const invokeRegisteredFunction: NonNullable<
        WrapperDeps["invokeRegisteredFunction"]
      > = (name, input, invokeOptions) =>
        invokeHostedFunction({
          name,
          owner:
            invokeOptions?.signal ??
            (shouldCancelHandlerOnDisconnect(request, options)
              ? request.signal
              : undefined),
          invoke: () =>
            services.cloudFunctions.invoke(name, input, {
              headers: getForwardedFunctionInvokeHeaders({
                request,
                functionName: name,
                userId: invokeOptions?.userId ?? userId,
                serviceAuth: options.serviceAuth,
              }),
            }),
        });

      const requiresAuth = options.requiresAuth ?? false;
      const anonymousAccessAllowed = options.anonymousAccessAllowed ?? false;
      const passThroughInvalidAuth = options.passThroughInvalidAuth ?? false;
      const hasServiceAuth = hasConfiguredServiceAuth(
        request,
        options.serviceAuth,
      );
      const serviceAuthUserId = hasServiceAuth
        ? getServiceAuthUserId(request, options.serviceAuth)
        : null;
      const oauthExposure =
        options.oauthExposure ?? (requiresAuth ? "auto" : false);

      const storage = createStorage(db);
      const baseDeps: WrapperDeps = {
        db,
        storage,
        services,
        getServerTimestamp,
        getApiUrl: () => apiUrl,
        getPublishableKey,
        request,
        userId: null,
        ...bindSearchHandlerWorkflows(
          { db, storage, services, getServerTimestamp },
          workflows,
        ),
        fixtureBundleId,
        invokeRegisteredFunction,
      };

      if (hasServiceAuth) {
        if (options.serviceAuth?.userIdHeader && !serviceAuthUserId) {
          return new Response(
            JSON.stringify({
              error: "Missing internal service user id",
            }),
            {
              status: 401,
              headers: {
                ...corsHeaders,
                "Content-Type": "application/json",
              },
            },
          );
        }
        userId = serviceAuthUserId;
      } else if (!options.skipAuthResolution) {
        const {
          buildApiAuthContext,
          buildOAuthUnauthorizedResponse,
          deriveRequiredScopeFromMethod,
          resolveAuthenticatedRequestUser,
        } = await import("~/features/mcp-server/utils/oauth.ts");
        const oauthContext =
          requiresAuth &&
          !options.requireServerVerifiedAuth &&
          oauthExposure === "auto"
            ? buildApiAuthContext(request)
            : null;
        const authResult = await resolveAuthenticatedRequestUser({
          request,
          deps: baseDeps,
          allowApiKey: options.allowApiKey,
          requireServerVerifiedAuth: options.requireServerVerifiedAuth ?? false,
          oauth: oauthContext
            ? {
                exposure: "auto",
                context: oauthContext,
                requiredScope: deriveRequiredScopeFromMethod(request.method),
              }
            : undefined,
        });

        if (!authResult.ok) {
          if (oauthContext) {
            return withCors(
              buildOAuthUnauthorizedResponse(oauthContext, authResult),
              corsHeaders,
            );
          }

          if (
            requiresAuth ||
            (authResult.invalidToken && !passThroughInvalidAuth)
          ) {
            return new Response(
              JSON.stringify({
                error: authResult.invalidToken
                  ? "Unauthorized"
                  : "Authentication required",
              }),
              {
                status: 401,
                headers: {
                  ...corsHeaders,
                  "Content-Type": "application/json",
                },
              },
            );
          }
        } else {
          userId = authResult.userId;
          authClaims = authResult.authClaims ?? null;
        }
      }

      if (options.demoAccess !== "read") assertUserCanWrite(userId);

      const payload = (
        options.skipBodyParsing
          ? undefined
          : request.method === "POST"
            ? await readFunctionInput(request)
            : {}
      ) as Input;

      const deps: WrapperDeps = {
        ...baseDeps,
        userId,
        authClaims,
        isServiceRequest: hasServiceAuth,
      };
      const result = await runFunctionHandler({
        handler: fn,
        input: payload,
        deps,
        options,
      });

      if (result instanceof Response) {
        return withCors(result, corsHeaders);
      }
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    } catch (error: unknown) {
      if (isRequestDisconnectError(error, request.signal)) {
        return new Response(
          JSON.stringify({
            error: "Request cancelled",
            message: "Request cancelled",
          }),
          {
            status: 499,
            headers: {
              ...corsHeaders,
              "Content-Type": "application/json",
            },
          },
        );
      }
      let message: string;
      let errorCode: string | undefined;
      let provider: string | undefined;
      let httpStatus: number | undefined;
      if (error instanceof Error) {
        message = error.message;
        const typedError = error as Error & {
          errorCode?: unknown;
          provider?: unknown;
          httpStatus?: unknown;
        };
        if (typeof typedError.errorCode === "string") {
          errorCode = typedError.errorCode;
        }
        if (typeof typedError.provider === "string") {
          provider = typedError.provider;
        }
        if (
          typeof typedError.httpStatus === "number" &&
          Number.isInteger(typedError.httpStatus) &&
          typedError.httpStatus >= 400 &&
          typedError.httpStatus <= 599
        ) {
          httpStatus = typedError.httpStatus;
        }
      } else if (error && typeof error === "object") {
        const errObj = error as Record<string, unknown>;
        if (typeof errObj.errorCode === "string") {
          errorCode = errObj.errorCode;
        }
        if (typeof errObj.provider === "string") {
          provider = errObj.provider;
        }
        if (
          typeof errObj.httpStatus === "number" &&
          Number.isInteger(errObj.httpStatus) &&
          errObj.httpStatus >= 400 &&
          errObj.httpStatus <= 599
        ) {
          httpStatus = errObj.httpStatus;
        }
        message = errObj.message
          ? String(errObj.message)
          : errObj.details
            ? String(errObj.details)
            : errObj.code
              ? `Error code: ${errObj.code}`
              : Object.keys(errObj).length > 0
                ? JSON.stringify(errObj, Object.getOwnPropertyNames(errObj))
                : "Unknown error object";
      } else {
        message = String(error);
      }
      const status = httpStatus ?? 500;
      const publicMessage = status >= 500 ? "Internal server error" : message;
      if (status >= 500) {
        console.error("Function error:", message, error);
      }
      return new Response(
        JSON.stringify({
          error: publicMessage,
          message: publicMessage,
          ...(errorCode ? { errorCode } : {}),
          ...(provider ? { provider } : {}),
        }),
        {
          status,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        },
      );
    }
  };
}
