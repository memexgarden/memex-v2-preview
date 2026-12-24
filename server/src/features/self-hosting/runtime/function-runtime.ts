import {
  jsonResponse,
  normalizeFunctionError,
  resolveFunctionCorsHeaders,
  withHeaders,
} from "./function-response";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  BACKGROUND_WORKER_USER_ID_HEADER,
  backgroundWorkerFunctionNames,
  backgroundWorkerServiceAuth,
} from "~/features/core/utils/background-worker-service-auth";
import {
  invokeDirectFunction,
  invokeDirectStreamFunction,
} from "~/features/core/live/direct-invoke";
import { nestedReadSignal } from "~/features/core/live/internal-invoke";
import { loadRegisteredFunctionOptions } from "~/features/core/live/generated-options";
import type {
  RegisteredFunctionName,
  RegisteredFunctionNames,
} from "~/features/cloud-functions/types";
import type {
  BackgroundFunctionTaskTracker,
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { setupDatabaseDeps } from "~/features/core/live/setup-deps";
import { selfHostedOAuthRequestHandlers as oauth } from "~/features/core/live/self-hosted-oauth";
import { readFunctionInput } from "~/features/core/handlers/function-input";
import { shouldCancelHandlerOnDisconnect } from "~/features/core/handlers/handler-effect";
import { isRequestDisconnectError } from "~/features/core/utils/boundary-effect";
import {
  RequestBodyTooLargeError,
  toWebRequest,
  writeWebResponse,
} from "../../core/utils/node-http";
import type { SelfHostedServerConfig } from "./config";

const FUNCTION_PATH_PREFIX = "/api/v1/functions/";
const DEFAULT_ALLOWED_HEADERS = [
  "Authorization",
  "Content-Type",
  "Idempotency-Key",
  "Stripe-Signature",
  "x-memex-key",
  "x-api-key",
  "x-user-id",
  "x-agent-service-token",
  "x-background-worker-token",
  "x-background-worker-user-id",
  "x-memex-client-type",
  "x-memex-client-version",
  "x-memex-protocol-min",
  "x-memex-protocol-max",
  "x-memex-instance-id",
].join(", ");

type RuntimeDependencies = ReturnType<typeof setupDatabaseDeps>;

function constantTimeEquals(expected: string, actual: string): boolean {
  const expectedHash = createHash("sha256").update(expected).digest();
  const actualHash = createHash("sha256").update(actual).digest();
  return (
    timingSafeEqual(expectedHash, actualHash) &&
    expected.length === actual.length
  );
}

function getServiceAuthUserId(
  request: Request,
  serviceAuth: FunctionHandlerOptions["serviceAuth"],
): string | null {
  const headerName =
    serviceAuth?.userIdHeader?.trim() ||
    (serviceAuth?.envVar === backgroundWorkerServiceAuth.envVar
      ? BACKGROUND_WORKER_USER_ID_HEADER
      : null);
  return (headerName ? request.headers.get(headerName)?.trim() : null) || null;
}

function hasConfiguredServiceAuth(
  request: Request,
  serviceAuth: FunctionHandlerOptions["serviceAuth"],
): boolean {
  const expectedToken = serviceAuth?.envVar
    ? process.env[serviceAuth.envVar]?.trim()
    : undefined;
  const headerName = serviceAuth?.headerName?.trim();
  const candidateToken = headerName
    ? request.headers.get(headerName)?.trim()
    : undefined;

  return Boolean(
    expectedToken &&
    candidateToken &&
    constantTimeEquals(expectedToken, candidateToken),
  );
}

function createBackgroundTaskOwner(logger: LoggerServiceInterface): {
  tracker: BackgroundFunctionTaskTracker;
  waitUntil: (promise: Promise<unknown>) => void;
  waitForAll: () => Promise<void>;
} {
  const activeTasks = new Set<Promise<unknown>>();
  const trackedPromises = new WeakSet<Promise<unknown>>();

  const trackPromise = (
    promise: Promise<unknown>,
    onFailure: (error: unknown) => void,
  ) => {
    const task = Promise.resolve(promise);
    if (trackedPromises.has(task)) return;
    trackedPromises.add(task);
    activeTasks.add(task);
    void task.catch(onFailure).finally(() => activeTasks.delete(task));
  };

  return {
    tracker: {
      track: ({ functionName, promise, contextLabel }) => {
        trackPromise(promise, (error: unknown) => {
          logger.error("Background function task failed", {
            functionName,
            contextLabel,
            error,
          });
        });
      },
    },
    waitUntil: (promise) => {
      trackPromise(promise, (error: unknown) => {
        logger.error("Background function failed", { error });
      });
    },
    waitForAll: async () => {
      while (activeTasks.size > 0) {
        await Promise.allSettled(activeTasks);
      }
    },
  };
}

function getFunctionName(
  pathname: string,
  functionNames: RegisteredFunctionNames,
): RegisteredFunctionName | null {
  if (!pathname.startsWith(FUNCTION_PATH_PREFIX)) return null;
  const rawName = pathname.slice(FUNCTION_PATH_PREFIX.length).split("/", 1)[0];
  if (!rawName) return null;

  let name: string;
  try {
    name = decodeURIComponent(rawName);
  } catch {
    return null;
  }

  return functionNames.isRegisteredUnaryFunctionName(name) ||
    functionNames.isRegisteredStreamFunctionName(name)
    ? name
    : null;
}

export function createSelfHostedFunctionRuntime({
  config,
  logger,
  functionNames,
  createServices,
}: {
  config: SelfHostedServerConfig;
  logger: LoggerServiceInterface;
  functionNames: RegisteredFunctionNames;
  /** Supplies the Services in place of the production ones. Test mode needs it. */
  createServices?: () => FunctionHandlerDeps["services"];
}) {
  let dependenciesPromise: Promise<RuntimeDependencies> | null = null;
  const backgroundTasks = createBackgroundTaskOwner(logger);
  const backgroundTaskTracker = backgroundTasks.tracker;
  (
    globalThis as typeof globalThis & {
      EdgeRuntime?: { waitUntil: (promise: Promise<unknown>) => void };
    }
  ).EdgeRuntime = { waitUntil: backgroundTasks.waitUntil };

  const getDependencies = async (): Promise<RuntimeDependencies> => {
    if (!dependenciesPromise) {
      dependenciesPromise = Promise.resolve().then(() =>
        setupDatabaseDeps({ services: createServices?.() }),
      );
    }
    try {
      return await dependenciesPromise;
    } catch (error) {
      dependenciesPromise = null;
      throw error;
    }
  };

  const buildHandlerDependencies = ({
    dependencies,
    request,
    userId,
    isServiceRequest = false,
    authClaims = null,
    detachNestedSignals = false,
  }: {
    dependencies: RuntimeDependencies;
    request: Request;
    userId: string | null;
    isServiceRequest?: boolean;
    authClaims?: Record<string, unknown> | null;
    detachNestedSignals?: boolean;
  }): FunctionHandlerDeps => {
    const handlerDependencies: FunctionHandlerDeps = {
      ...dependencies,
      getApiUrl: () => config.discovery.publicOrigin,
      getPublishableKey: () => config.discovery.publishableKey,
      request,
      userId,
      authClaims,
      isServiceRequest,
      backgroundTaskTracker,
      invokeRegisteredFunction: async (name, input, invokeOptions) => {
        const isUnary = functionNames.isRegisteredUnaryFunctionName(name);
        const isStream =
          !isUnary && functionNames.isRegisteredStreamFunctionName(name);
        if (!isUnary && !isStream) {
          throw new Error(`Function "${name}" is not registered`);
        }
        const nestedOptions = await loadRegisteredFunctionOptions(name);
        const nestedUserId = invokeOptions?.userId ?? userId;
        const isBackgroundWorker = backgroundWorkerFunctionNames.has(name);
        const nestedSignal = nestedReadSignal({
          owner:
            invokeOptions?.signal ??
            (detachNestedSignals ? undefined : request.signal),
          name,
          options: nestedOptions,
        });
        const shouldDetachSignal = !nestedSignal;
        const nestedRequest =
          nestedSignal === request.signal
            ? request
            : new Request(request.url, {
                method: request.method,
                headers: request.headers,
                signal: nestedSignal,
              });
        const nestedDependencies = buildHandlerDependencies({
          dependencies,
          request: nestedRequest,
          userId: nestedUserId,
          // Hosted Memex makes this call with a service token. Without the same
          // mark, the X key actions refuse a user of the MCP server.
          isServiceRequest: isBackgroundWorker || name === "execute-action",
          authClaims: nestedUserId === userId ? authClaims : null,
          detachNestedSignals: shouldDetachSignal,
        });
        const invocationOptions = {
          ...nestedOptions,
          cancelOnDisconnect: !shouldDetachSignal,
        };
        if (isUnary) {
          return invokeDirectFunction(
            name,
            input as never,
            nestedDependencies,
            invocationOptions,
          );
        }
        return invokeDirectStreamFunction(
          name,
          input as never,
          nestedDependencies,
          invocationOptions,
        );
      },
    };
    return handlerDependencies;
  };

  return {
    async dispatch(params: {
      request: IncomingMessage;
      response: ServerResponse;
      url: URL;
    }): Promise<void> {
      const functionName = getFunctionName(params.url.pathname, functionNames);
      if (!functionName) {
        await writeWebResponse({
          requestMethod: params.request.method ?? "GET",
          source: jsonResponse(
            {
              error: "function_not_found",
              message: "Function route not found",
            },
            404,
          ),
          target: params.response,
        });
        return;
      }

      const disconnected = new AbortController();
      const onResponseClose = () => {
        if (!params.response.writableFinished) {
          disconnected.abort();
        }
      };
      params.response.once("close", onResponseClose);

      let request: Request | null = null;
      let corsHeaders: Record<string, string> = {};
      try {
        const options = await loadRegisteredFunctionOptions(functionName);
        request = await toWebRequest({
          request: params.request,
          url: params.url,
          maxBodyBytes: config.maxRequestBodyBytes,
          signal: disconnected.signal,
        });

        const cors = resolveFunctionCorsHeaders({ request, options, config });
        corsHeaders = cors.headers;
        if (request.method === "OPTIONS") {
          const requestedHeaders = request.headers
            .get("access-control-request-headers")
            ?.trim();
          await writeWebResponse({
            requestMethod: request.method,
            source: cors.allowed
              ? new Response(null, {
                  status: 204,
                  headers: {
                    ...cors.headers,
                    "Access-Control-Allow-Methods":
                      "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
                    "Access-Control-Allow-Headers":
                      requestedHeaders || DEFAULT_ALLOWED_HEADERS,
                    "Access-Control-Max-Age": "3600",
                  },
                })
              : jsonResponse({ error: "Origin not allowed" }, 403),
            target: params.response,
          });
          return;
        }
        if (!cors.allowed) {
          await writeWebResponse({
            requestMethod: request.method,
            source: jsonResponse({ error: "Origin not allowed" }, 403),
            target: params.response,
          });
          return;
        }

        if (
          options.serviceAuth &&
          !options.requiresAuth &&
          !options.anonymousAccessAllowed &&
          !hasConfiguredServiceAuth(request, options.serviceAuth)
        ) {
          await writeWebResponse({
            requestMethod: request.method,
            source: withHeaders(
              jsonResponse({ error: "Unauthorized" }, 401),
              corsHeaders,
            ),
            target: params.response,
          });
          return;
        }

        const dependencies = await getDependencies();
        let userId: string | null = null;
        let authClaims: Record<string, unknown> | null = null;
        const hasServiceAuth = hasConfiguredServiceAuth(
          request,
          options.serviceAuth,
        );
        const serviceAuthUserId = hasServiceAuth
          ? getServiceAuthUserId(request, options.serviceAuth)
          : null;
        const requiresAuth = options.requiresAuth ?? false;
        const oauthExposure =
          options.oauthExposure ?? (requiresAuth ? "auto" : false);

        if (hasServiceAuth) {
          if (options.serviceAuth?.userIdHeader && !serviceAuthUserId) {
            await writeWebResponse({
              requestMethod: request.method,
              source: withHeaders(
                jsonResponse(
                  {
                    error: "Missing internal service user id",
                  },
                  401,
                ),
                corsHeaders,
              ),
              target: params.response,
            });
            return;
          }
          userId = serviceAuthUserId;
        } else if (!options.skipAuthResolution) {
          const baseDependencies = buildHandlerDependencies({
            dependencies,
            request,
            userId: null,
          });
          const oauthContext =
            requiresAuth &&
            !options.requireServerVerifiedAuth &&
            oauthExposure === "auto"
              ? oauth.buildApiAuthContext(request)
              : null;
          const authResult = await oauth.resolveAuthenticatedRequestUser({
            request,
            deps: baseDependencies,
            allowApiKey: options.allowApiKey,
            requireServerVerifiedAuth:
              options.requireServerVerifiedAuth ?? false,
            oauth: oauthContext
              ? {
                  exposure: "auto",
                  context: oauthContext,
                  requiredScope: oauth.deriveRequiredScopeFromMethod(
                    request.method,
                  ),
                }
              : undefined,
          });

          if (!authResult.ok) {
            if (oauthContext) {
              await writeWebResponse({
                requestMethod: request.method,
                source: withHeaders(
                  oauth.buildOAuthUnauthorizedResponse(
                    oauthContext,
                    authResult,
                  ),
                  corsHeaders,
                ),
                target: params.response,
              });
              return;
            }
            if (
              requiresAuth ||
              (authResult.invalidToken && !options.passThroughInvalidAuth)
            ) {
              await writeWebResponse({
                requestMethod: request.method,
                source: withHeaders(
                  jsonResponse(
                    {
                      error: authResult.invalidToken
                        ? "Unauthorized"
                        : "Authentication required",
                    },
                    401,
                  ),
                  corsHeaders,
                ),
                target: params.response,
              });
              return;
            }
          } else {
            userId = authResult.userId;
            authClaims = authResult.authClaims ?? null;
          }
        }

        if (options.demoAccess !== "read") assertUserCanWrite(userId);

        const input = options.skipBodyParsing
          ? undefined
          : request.method === "POST"
            ? await readFunctionInput(request)
            : Object.fromEntries(new URL(request.url).searchParams.entries());
        const handlerDependencies = buildHandlerDependencies({
          dependencies,
          request,
          userId,
          isServiceRequest: hasServiceAuth,
          authClaims,
          detachNestedSignals: !shouldCancelHandlerOnDisconnect(
            request,
            options,
          ),
        });
        const result = functionNames.isRegisteredStreamFunctionName(
          functionName,
        )
          ? await invokeDirectStreamFunction(
              functionName,
              input as never,
              handlerDependencies,
              options,
            )
          : await invokeDirectFunction(
              functionName,
              input as never,
              handlerDependencies,
              options,
            );
        const response =
          result instanceof Response ? result : jsonResponse(result, 200);
        await writeWebResponse({
          requestMethod: request.method,
          source: withHeaders(response, corsHeaders),
          target: params.response,
          signal: disconnected.signal,
        });
      } catch (error: unknown) {
        if (
          (request === null &&
            !params.request.complete &&
            disconnected.signal.aborted &&
            error instanceof Error &&
            "code" in error &&
            error.code === "ECONNRESET") ||
          isRequestDisconnectError(
            error,
            request?.signal ?? disconnected.signal,
          )
        ) {
          if (
            !disconnected.signal.aborted &&
            !params.response.headersSent &&
            !params.response.destroyed &&
            !params.response.writableEnded
          ) {
            await writeWebResponse({
              requestMethod: request?.method ?? params.request.method ?? "GET",
              source: withHeaders(
                jsonResponse(
                  { error: "Request cancelled", message: "Request cancelled" },
                  499,
                ),
                corsHeaders,
              ),
              target: params.response,
              signal: disconnected.signal,
            });
          }
          return;
        }
        const bodyTooLarge = error instanceof RequestBodyTooLargeError;
        const normalized = normalizeFunctionError(error);
        const status = bodyTooLarge ? 413 : (normalized.httpStatus ?? 500);
        if (status >= 500) {
          logger.error("Self-hosted function failed", {
            functionName,
            error,
          });
        }
        if (
          disconnected.signal.aborted ||
          params.response.destroyed ||
          params.response.writableEnded
        ) {
          return;
        }
        if (params.response.headersSent) {
          params.response.destroy(error as Error);
          return;
        }
        await writeWebResponse({
          requestMethod: request?.method ?? params.request.method ?? "GET",
          source: withHeaders(
            jsonResponse(
              bodyTooLarge
                ? {
                    error: "request_body_too_large",
                    message: normalized.message,
                  }
                : {
                    error:
                      status >= 500
                        ? "Internal server error"
                        : normalized.message,
                    message: normalized.message,
                    ...(normalized.errorCode
                      ? {
                          errorCode: normalized.errorCode,
                        }
                      : {}),
                  },
              status,
            ),
            corsHeaders,
          ),
          target: params.response,
          signal: disconnected.signal,
        });
      } finally {
        params.response.off("close", onResponseClose);
      }
    },
    waitForBackgroundTasks: backgroundTasks.waitForAll,
  };
}
