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
import { Cause, Effect } from "effect";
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
import { readFunctionInputEffect } from "~/features/core/handlers/function-input";
import { shouldCancelHandlerOnDisconnect } from "~/features/core/handlers/handler-effect";
import { attempt, attemptSync } from "~/features/core/utils/attempt";
import {
  isRequestDisconnectError,
  runBoundaryEffect,
} from "~/features/core/utils/boundary-effect";
import {
  readWebRequest,
  RequestBodyTooLargeError,
  sendWebResponse,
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

type DispatchedCall = {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
};

type FunctionCaller = {
  userId: string | null;
  authClaims: Record<string, unknown> | null;
  isServiceRequest: boolean;
};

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

function preflightResponse(request: Request): Response {
  const requestedHeaders = request.headers
    .get("access-control-request-headers")
    ?.trim();
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Methods":
        "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers":
        requestedHeaders || DEFAULT_ALLOWED_HEADERS,
      "Access-Control-Max-Age": "3600",
    },
  });
}

function failureResponse(error: unknown): Response {
  const {
    message,
    errorCode,
    httpStatus = 500,
  } = normalizeFunctionError(error);
  if (error instanceof RequestBodyTooLargeError) {
    return jsonResponse({ error: "request_body_too_large", message }, 413);
  }
  return jsonResponse(
    {
      error: httpStatus >= 500 ? "Internal server error" : message,
      message,
      ...(errorCode ? { errorCode } : {}),
    },
    httpStatus,
  );
}

function isDisconnect(
  error: unknown,
  { request }: DispatchedCall,
  signal: AbortSignal,
): boolean {
  const uploadStopped =
    signal.aborted &&
    !request.complete &&
    error instanceof Error &&
    "code" in error &&
    error.code === "ECONNRESET";
  return uploadStopped || isRequestDisconnectError(error, signal);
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
  let sharedDependencies: RuntimeDependencies | undefined;
  const backgroundTasks = createBackgroundTaskOwner(logger);
  (
    globalThis as typeof globalThis & {
      EdgeRuntime?: { waitUntil: (promise: Promise<unknown>) => void };
    }
  ).EdgeRuntime = { waitUntil: backgroundTasks.waitUntil };

  const getDependencies = attemptSync(
    () =>
      (sharedDependencies ??= setupDatabaseDeps({
        services: createServices?.(),
      })),
  );

  const buildHandlerDependencies = ({
    dependencies,
    request,
    userId,
    isServiceRequest = false,
    authClaims = null,
    detachNestedSignals = false,
    backgroundTaskTracker = backgroundTasks.tracker,
  }: {
    dependencies: RuntimeDependencies;
    request: Request;
    userId: string | null;
    isServiceRequest?: boolean;
    authClaims?: Record<string, unknown> | null;
    detachNestedSignals?: boolean;
    backgroundTaskTracker?: BackgroundFunctionTaskTracker;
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
          backgroundTaskTracker:
            invokeOptions?.backgroundTaskTracker ?? backgroundTaskTracker,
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

  /** Finds who makes the call. A `Response` refuses it. */
  const resolveCaller = Effect.fnUntraced(function* (
    request: Request,
    options: FunctionHandlerOptions,
    dependencies: RuntimeDependencies,
  ): Effect.fn.Return<FunctionCaller | Response, unknown> {
    const anonymous = {
      userId: null,
      authClaims: null,
      isServiceRequest: false,
    };
    if (hasConfiguredServiceAuth(request, options.serviceAuth)) {
      const userId = getServiceAuthUserId(request, options.serviceAuth);
      return options.serviceAuth?.userIdHeader && !userId
        ? jsonResponse({ error: "Missing internal service user id" }, 401)
        : { userId, authClaims: null, isServiceRequest: true };
    }
    if (options.skipAuthResolution) return anonymous;

    const requiresAuth = options.requiresAuth ?? false;
    const requireServerVerifiedAuth =
      options.requireServerVerifiedAuth ?? false;
    const oauthExposure =
      options.oauthExposure ?? (requiresAuth ? "auto" : false);
    const oauthContext =
      requiresAuth && !requireServerVerifiedAuth && oauthExposure === "auto"
        ? oauth.buildApiAuthContext(request)
        : null;
    const authResult = yield* attempt(() =>
      oauth.resolveAuthenticatedRequestUser({
        request,
        deps: buildHandlerDependencies({ dependencies, request, userId: null }),
        allowApiKey: options.allowApiKey,
        requireServerVerifiedAuth,
        oauth: oauthContext
          ? {
              exposure: "auto",
              context: oauthContext,
              requiredScope: oauth.deriveRequiredScopeFromMethod(
                request.method,
              ),
            }
          : undefined,
      }),
    );
    if (authResult.ok) {
      return {
        userId: authResult.userId,
        authClaims: authResult.authClaims ?? null,
        isServiceRequest: false,
      };
    }
    if (oauthContext) {
      return oauth.buildOAuthUnauthorizedResponse(oauthContext, authResult);
    }
    if (authResult.invalidToken) {
      return requiresAuth || !options.passThroughInvalidAuth
        ? jsonResponse({ error: "Unauthorized" }, 401)
        : anonymous;
    }
    return requiresAuth
      ? jsonResponse({ error: "Authentication required" }, 401)
      : anonymous;
  });

  const callFunction = Effect.fnUntraced(function* (
    functionName: RegisteredFunctionName,
    request: Request,
    options: FunctionHandlerOptions,
  ): Effect.fn.Return<Response, unknown> {
    if (
      options.serviceAuth &&
      !options.requiresAuth &&
      !options.anonymousAccessAllowed &&
      !hasConfiguredServiceAuth(request, options.serviceAuth)
    ) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }
    const dependencies = yield* getDependencies;
    const caller = yield* resolveCaller(request, options, dependencies);
    if (caller instanceof Response) return caller;
    if (options.demoAccess !== "read") {
      yield* attemptSync(() => assertUserCanWrite(caller.userId));
    }

    const input = options.skipBodyParsing
      ? undefined
      : request.method === "POST"
        ? yield* readFunctionInputEffect(request)
        : Object.fromEntries(new URL(request.url).searchParams.entries());
    const handlerDependencies = buildHandlerDependencies({
      dependencies,
      request,
      ...caller,
      detachNestedSignals: !shouldCancelHandlerOnDisconnect(request, options),
    });
    const result: unknown = yield* attempt(() =>
      functionNames.isRegisteredStreamFunctionName(functionName)
        ? invokeDirectStreamFunction(
            functionName,
            input as never,
            handlerDependencies,
            options,
          )
        : invokeDirectFunction(
            functionName,
            input as never,
            handlerDependencies,
            options,
          ),
    );
    return result instanceof Response ? result : jsonResponse(result, 200);
  });

  const answerCall = Effect.fnUntraced(function* (
    call: DispatchedCall,
    functionName: RegisteredFunctionName,
    signal: AbortSignal,
  ): Effect.fn.Return<void, unknown> {
    const { response: target } = call;
    let requestMethod = call.request.method ?? "GET";
    let corsHeaders: Record<string, string> = {};
    const send = (source: Response) =>
      Effect.suspend(() =>
        sendWebResponse({
          requestMethod,
          source: withHeaders(source, corsHeaders),
          target,
          signal,
        }),
      );

    const answer = Effect.gen(function* () {
      const options = yield* attempt(() =>
        loadRegisteredFunctionOptions(functionName),
      );
      const request = yield* readWebRequest({
        request: call.request,
        url: call.url,
        maxBodyBytes: config.maxRequestBodyBytes,
        signal,
      });
      requestMethod = request.method;
      const cors = resolveFunctionCorsHeaders({ request, options, config });
      corsHeaders = cors.headers;
      if (!cors.allowed) {
        return yield* send(jsonResponse({ error: "Origin not allowed" }, 403));
      }
      yield* send(
        request.method === "OPTIONS"
          ? preflightResponse(request)
          : yield* callFunction(functionName, request, options),
      );
    });

    const answerFailure = (error: unknown) =>
      Effect.suspend(() => {
        const failure = failureResponse(error);
        if (failure.status >= 500 && !isDisconnect(error, call, signal)) {
          logger.error("Self-hosted function failed", { functionName, error });
        }
        if (signal.aborted || target.destroyed || target.writableEnded) {
          return Effect.void;
        }
        if (target.headersSent) {
          target.destroy(error as Error);
          return Effect.void;
        }
        return send(failure);
      });

    // A handler or an adapter can also throw, so a defect gets an answer too.
    yield* answer.pipe(
      Effect.catchCause((cause) => answerFailure(Cause.squash(cause))),
    );
  });

  const dispatchCall = (call: DispatchedCall): Effect.Effect<void, unknown> => {
    const functionName = getFunctionName(call.url.pathname, functionNames);
    if (!functionName) {
      return sendWebResponse({
        requestMethod: call.request.method ?? "GET",
        source: jsonResponse(
          {
            error: "function_not_found",
            message: "Function route not found",
          },
          404,
        ),
        target: call.response,
      });
    }
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const disconnected = new AbortController();
        const onClose = () => {
          if (!call.response.writableFinished) disconnected.abort();
        };
        call.response.once("close", onClose);
        return { signal: disconnected.signal, onClose };
      }),
      ({ signal }) => answerCall(call, functionName, signal),
      ({ onClose }) => Effect.sync(() => call.response.off("close", onClose)),
    );
  };

  return {
    buildHandlerDependencies,
    /**
     * The client that leaves does not stop this work: the handler decides
     * whether its read stops or its accepted write finishes.
     */
    dispatch: (call: DispatchedCall): Promise<void> =>
      runBoundaryEffect(dispatchCall(call)),
    waitForBackgroundTasks: backgroundTasks.waitForAll,
  };
}
