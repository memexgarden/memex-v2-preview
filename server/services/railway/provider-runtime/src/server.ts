import { Cause, Effect, Exit, Scope } from "effect";
import { corsHeaders, header } from "./features/core/utils/request-headers";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { handleConnectionRequest } from "./features/subscription-auth/handlers/connection-routes";
import { handleExecutionRequest } from "./features/provider-execution/handlers/execution-routes";
import { handlePreferenceRequest } from "./features/provider-execution/handlers/preference-routes";
import { answerWithActivity } from "./features/core/utils/request-activity";
import { writeExecutionError } from "./features/provider-execution/handlers/execution-errors";
import { PROVIDER_RUNTIME_ANSWER_HEADER } from "@app/common/features/core/utils/provider-runtime-protocol";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import {
  ReadOnlyDemoAccountError,
  isDemoUserId,
} from "@app/common/features/demo-mode/types";
import {
  createIdleSleepController,
  listenServerWithSocketActivation,
} from "@app/common/features/core/utils/runtime-idle-sleep";
import {
  AuthServiceUnavailableError,
  authenticateRuntimeRequest,
} from "./features/core/utils/request-auth";
import { loadEnv } from "./features/core/utils/env";
import { getBearerToken, writeJson } from "./features/core/utils/http";
import { ModelCatalogPendingError } from "./features/provider-models/utils/model-catalog-pending-error";
import { applyBackendNetworkDefaults } from "../../../../launcher/network-defaults.mjs";
import { createProviderRuntime } from "./features/core/live/create-provider-runtime";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "./features/core/utils/runtime-scope";

applyBackendNetworkDefaults();
const env = loadEnv();
const processScope = createRuntimeScope();
const {
  executionCapacity,
  executionCoordinator,
  subscriptionAuth,
  subscriptionKeepAlive,
  autoTaggingRetry,
  modelCatalogRefresh,
  connections,
  credentials,
  processes,
  adapters,
  logins,
  connectionRoutes,
  preferenceRoutes,
  executionRoutes,
} = createProviderRuntime(env, { processScope });

function resolveAllowedOrigin(origin: string | undefined): string {
  if (env.allowedOrigins.length === 0) return "*";
  return origin && env.allowedOrigins.includes(origin)
    ? origin
    : env.allowedOrigins[0];
}

let stopping = false;
const pendingRequests = new Set<Promise<void>>();

function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    response.setHeader(
      "Access-Control-Allow-Origin",
      resolveAllowedOrigin(request.headers.origin),
    );
    response.setHeader("Vary", "Origin");
    response.setHeader(PROVIDER_RUNTIME_ANSWER_HEADER, "1");
    if (stopping) {
      writeJson(
        response,
        503,
        { error: "Provider runtime is shutting down" },
        corsHeaders(),
      );
      return;
    }
    const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
    for (const login of logins) {
      const handled = yield* Effect.tryPromise({
        try: () => login.handle(request, response),
        catch: (error) => error,
      });
      if (handled) return;
    }
    if (request.method === "OPTIONS") {
      response.writeHead(204, corsHeaders());
      response.end();
      return;
    }
    if (request.method === "GET" && url.pathname === "/health") {
      writeJson(
        response,
        200,
        {
          ok: true,
          service: "provider-runtime",
          providers: adapters.list().map((adapter) => adapter.provider),
          executionCapacity: executionCapacity.snapshot(),
        },
        corsHeaders(),
      );
      return;
    }

    yield* Effect.gen(function* () {
      const auth = yield* Effect.tryPromise({
        try: () =>
          authenticateRuntimeRequest({
            bearerToken: getBearerToken(request),
            serviceToken: header(request, "x-provider-runtime-token"),
            serviceUserId: header(request, "x-memex-user-id"),
            expectedServiceToken: env.internalServiceToken,
            authOrigin: env.authOrigin,
            publishableKey: env.publishableKey,
            publicOrigin: env.publicOrigin,
          }),
        catch: (error) => error,
      });

      if (request.method === "GET" && url.pathname === "/connections") {
        if (!isDemoUserId(auth.userId)) {
          for (const login of logins) {
            yield* Effect.tryPromise({
              try: () => login.claimForUser(auth.userId),
              catch: (error) => error,
            });
          }
        }
        const listed = yield* Effect.tryPromise({
          try: () => connections.list(auth.userId),
          catch: (error) => error,
        });
        writeJson(response, 200, { connections: listed }, corsHeaders());
        return;
      }

      // Even GET routes such as task selection can trigger model discovery.
      yield* Effect.try({
        try: () => assertUserCanWrite(auth.userId),
        catch: (error) => error,
      });

      const authenticated = { request, response, url, auth };
      if (
        yield* Effect.tryPromise({
          try: () => handleConnectionRequest(connectionRoutes, authenticated),
          catch: (error) => error,
        })
      ) {
        return;
      }
      if (
        yield* Effect.tryPromise({
          try: () => handlePreferenceRequest(preferenceRoutes, authenticated),
          catch: (error) => error,
        })
      ) {
        return;
      }
      if (yield* handleExecutionRequest(executionRoutes, authenticated)) return;

      writeJson(response, 404, { error: "Not found" }, corsHeaders());
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          if (error instanceof ReadOnlyDemoAccountError) {
            writeJson(
              response,
              error.httpStatus,
              { error: error.message, code: error.errorCode },
              corsHeaders(),
            );
            return;
          }
          if (error instanceof AuthServiceUnavailableError) {
            writeJson(
              response,
              503,
              { error: error.message, code: "auth_service_unavailable" },
              corsHeaders(),
            );
            return;
          }
          if (error instanceof ModelCatalogPendingError) {
            writeJson(
              response,
              503,
              { error: error.message, code: "model_catalog_refreshing" },
              {
                ...corsHeaders(),
                "Retry-After": "30",
              },
            );
            return;
          }
          if (writeExecutionError(response, error)) return;
          const message =
            error instanceof Error ? error.message : String(error);
          const status = /bearer token|service token/i.test(message)
            ? 401
            : 400;
          writeJson(response, status, { error: message }, corsHeaders());
        }),
      ),
    );
  });
}

/** A refresh holds its claim for 60 seconds, so no save can take longer. */
const CREDENTIAL_SAVE_LIMIT = "60 seconds";

/**
 * The provider accepts a refresh token only once. An exit before the save of
 * its successor, or of a finished login, forces the user to connect again.
 */
const awaitCredentialSaves = Effect.gen(function* () {
  while (
    credentials.hasActiveRefreshes() ||
    subscriptionAuth.hasActiveCeremonies()
  ) {
    yield* Effect.sleep("50 millis");
  }
}).pipe(
  Effect.timeoutOrElse({
    duration: CREDENTIAL_SAVE_LIMIT,
    orElse: () =>
      Effect.sync(() =>
        console.error("[provider-runtime] credential_save_unfinished"),
      ),
  }),
);

let shutdownPromise: Promise<void> | null = null;

const idleSleep = createIdleSleepController({
  idleMinutes: env.idleSleepMinutes,
  isBusy: () =>
    executionCoordinator.hasActiveExecutions() ||
    processes.hasActiveProcesses() ||
    subscriptionAuth.hasActiveCeremonies() ||
    credentials.hasActiveRefreshes() ||
    subscriptionKeepAlive.hasActiveWork() ||
    modelCatalogRefresh.hasActiveWork() ||
    autoTaggingRetry.hasActiveWork(),
  onIdle: ({ idleMinutes }) => {
    console.warn(
      `[provider-runtime] idle exit ${JSON.stringify({
        idleMinutes,
        reason: "idle-timeout",
      })}`,
    );
    void shutdown().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  },
});

const server = createServer((request, response) => {
  const pending = answerWithActivity({
    request,
    response,
    beginActive: () => idleSleep.beginActive(),
    handle: handleRequest,
    processScope,
  });
  pendingRequests.add(pending);
  void pending.finally(() => pendingRequests.delete(pending));
});

async function shutdown(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  stopping = true;
  idleSleep.stop();
  shutdownPromise = runRuntimeEffect(
    Effect.gen(function* () {
      const serverClosed = server.listening
        ? new Promise<void>((resolve) => {
            server.close(() => resolve());
          })
        : Promise.resolve();
      modelCatalogRefresh.stop();
      subscriptionKeepAlive.stop();
      autoTaggingRetry.stop();
      subscriptionAuth.shutdown();
      credentials.shutdown();
      yield* Effect.promise(() => processes.shutdown());
      yield* Effect.all(
        [
          executionCoordinator.shutdown().pipe(Effect.ignore),
          modelCatalogRefresh.awaitDiscoveries(),
          awaitCredentialSaves,
          ...Array.from(pendingRequests, (pending) =>
            Effect.promise(() => pending).pipe(Effect.ignore),
          ),
        ],
        { concurrency: "unbounded" },
      );
      yield* Effect.promise(() => autoTaggingRetry.settled());
      yield* Scope.close(processScope, Exit.void);
      server.closeIdleConnections?.();
      server.closeAllConnections();
      yield* Effect.promise(() => serverClosed);
    }),
  );
  return shutdownPromise;
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void shutdown().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}

listenServerWithSocketActivation(
  server,
  {
    port: env.port,
    env: process.env,
    pid: process.pid,
  },
  (target) => {
    console.warn(
      target.kind === "fd"
        ? `provider-runtime listening on fd ${target.fd}`
        : `provider-runtime listening on :${target.port}`,
    );
    subscriptionKeepAlive.start();
    idleSleep.start();
  },
);
