import { backendLogger } from "../../core/live/backend-logger";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { isWorkerStop } from "../../core/utils/direct-work";
import { Cause, Effect, Exit, Fiber, Scope } from "effect";
import http from "node:http";
import sharp from "sharp";
import { randomUUID } from "node:crypto";
import {
  backgroundRunnerFactories,
  getAvailableBackgroundRunnerNames,
} from "./registry";
import {
  createIdleSleepController,
  listenServerWithSocketActivation,
  parseIdleSleepMinutes,
} from "@app/common/features/core/utils/runtime-idle-sleep";
import type {
  BackgroundWorkerActivityReporter,
  BackgroundWorkerRunner,
} from "../types";
import { handleImageRenderRequest } from "./image-render-route";
import { createModelCatalogRefreshRoute } from "./model-catalog-route";
import { handlePdfInitializeRequest } from "./pdf-initialize-route";
import { installBackgroundWorkerProcessErrorHandlers } from "./process-error-handlers";
import { handleRunRequest } from "./run-route";
import { createBackgroundWorkersRuntimeDependencies } from "./runtime-dependencies";
import { sendJson, sendStopping } from "./runtime-helpers";
import { handleStorageQuotaRequest } from "./storage-quota-route";

const configuredImageRenderConcurrencyRaw =
  process.env.MEMEX_PERF_JOBS_IMAGE_RENDER_CONCURRENCY?.trim();
if (configuredImageRenderConcurrencyRaw) {
  const parsed = Number(configuredImageRenderConcurrencyRaw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(
      `Invalid MEMEX_PERF_JOBS_IMAGE_RENDER_CONCURRENCY "${configuredImageRenderConcurrencyRaw}": expected a non-negative integer`,
    );
  }
  if (parsed > 0) {
    sharp.concurrency(parsed);
    if (parsed <= 1) {
      sharp.cache(false);
    }
  }
}

const PORT = Number.parseInt(process.env.PORT ?? "8082", 10);
// The watchdog of the launcher kills a process 10 seconds after its stop
// signal, and the supervisor after 15.
const STOP_LIMIT = "9 seconds";

function parseEnabledRunnerNames() {
  const rawValue = process.env.ENABLED_BACKGROUND_RUNNERS?.trim() ?? "";
  if (!rawValue) {
    return [];
  }

  return [
    ...new Set(
      rawValue
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
}

const SEARCH_PG_DIRECT_POOL_GLOBAL_KEY = Symbol.for("memex.searchPgDirectPool");

type ClosablePgPool = {
  end?: () => Promise<void>;
};

async function closeDirectSearchPgPool() {
  const globalWithPool = globalThis as typeof globalThis & {
    [SEARCH_PG_DIRECT_POOL_GLOBAL_KEY]?: ClosablePgPool;
  };
  const pool = globalWithPool[SEARCH_PG_DIRECT_POOL_GLOBAL_KEY];
  if (!pool || typeof pool.end !== "function") {
    return;
  }
  Reflect.deleteProperty(globalWithPool, SEARCH_PG_DIRECT_POOL_GLOBAL_KEY);
  try {
    await pool.end();
  } catch (error) {
    backendLogger.error(
      "[background-workers] direct search pg pool close failed",
      {
        error,
      },
    );
  }
}

export async function startBackgroundWorkersRuntime(
  port = PORT,
  options: {
    /**
     * Ends when the process that this one replaces has ended. Runners start
     * only then, so recovery sees all work that it left. Direct calls do not
     * wait for it. Its scope closes when this process has no work left.
     */
    waitForPredecessor?: Effect.Effect<void, unknown, Scope.Scope>;
  } = {},
) {
  const {
    captureException,
    loadTranscriptionHandler,
    createImageRenderLogic,
    executeStorageQuota,
  } = createBackgroundWorkersRuntimeDependencies();
  installBackgroundWorkerProcessErrorHandlers({ captureException });
  const handleTranscriptionRequest = await loadTranscriptionHandler();
  const imageRenderLogic = createImageRenderLogic();
  const lifetime = new AbortController();
  const handleModelCatalogRefresh = createModelCatalogRefreshRoute({
    captureException,
    signal: lifetime.signal,
  });
  const availableRunnerNames = getAvailableBackgroundRunnerNames();
  const enabledRunnerNames = parseEnabledRunnerNames();
  const unknownRunnerNames = enabledRunnerNames.filter(
    (name) => !backgroundRunnerFactories.has(name),
  );

  if (unknownRunnerNames.length > 0) {
    throw new Error(
      `Unknown background runner(s): ${unknownRunnerNames.join(", ")}`,
    );
  }

  const startedRunners: Array<{
    name: string;
    runner: BackgroundWorkerRunner;
  }> = [];
  const startedRunnersByName = new Map<string, BackgroundWorkerRunner>();
  const activeRuns = new Map<Fiber.Fiber<void>, string>();
  const openRequests = new Set<Promise<void>>();
  const stoppingRunners = new Set<string>();
  let stopStep = "runners";
  const runnersWithPendingWork = new Set<string>();
  let stopping = false;
  let shutdownPromise: Promise<void> | null = null;
  let startup: Promise<void> | null = null;
  const processLock = Scope.makeUnsafe();

  const idleSleepMinutes = parseIdleSleepMinutes(
    process.env.MEMEX_IDLE_SLEEP_MINUTES,
  );
  const idleSleep = createIdleSleepController({
    idleMinutes: idleSleepMinutes,
    isBusy: () => activeRuns.size > 0,
    hasPendingWork: () => runnersWithPendingWork.size > 0,
    onIdle: ({ idleMinutes }) => {
      backendLogger.info("[background-workers] idle exit", {
        idleMinutes,
        reason: "idle-timeout",
      });
      void shutdown("idle-sleep").then(() => process.exit(0));
    },
  });

  const activityReporter: BackgroundWorkerActivityReporter | undefined =
    idleSleep.enabled
      ? {
          beginWorkCheck(runnerName: string) {
            const finishCheck = idleSleep.beginWorkCheck();
            return (outcome) => {
              if (outcome?.hasPendingWork !== undefined) {
                if (outcome.hasPendingWork) {
                  runnersWithPendingWork.add(runnerName);
                } else {
                  runnersWithPendingWork.delete(runnerName);
                }
              }
              finishCheck(Boolean(outcome?.didWork));
            };
          },
          noteWorkActivity() {
            idleSleep.noteActivity();
          },
          setPendingWork(runnerName: string, hasPendingWork: boolean) {
            if (hasPendingWork) {
              runnersWithPendingWork.add(runnerName);
            } else {
              runnersWithPendingWork.delete(runnerName);
            }
          },
        }
      : undefined;

  const handleHttpRequest = Effect.fnUntraced(function* (
    request: http.IncomingMessage,
    response: http.ServerResponse,
    requestId: string | string[],
    url: URL,
  ) {
    if (stopping) {
      sendStopping({ response, requestId });
      return;
    }

    if (
      startedRunnersByName.size < enabledRunnerNames.length &&
      (url.pathname === "/ping" ||
        url.pathname === "/runners" ||
        url.pathname === "/pdf/initialize" ||
        url.pathname.startsWith("/run/"))
    ) {
      sendJson(response, 503, {
        error: "Background workers are starting",
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/ping") {
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "x-request-id": requestId,
      });
      response.end(
        JSON.stringify({
          ok: true,
          enabledRunnerNames,
          availableRunnerNames,
        }),
      );
      return;
    }

    if (request.method === "GET" && url.pathname === "/runners") {
      sendJson(
        response,
        200,
        {
          availableRunnerNames,
          enabledRunnerNames,
        },
        {
          "x-request-id": requestId,
        },
      );
      return;
    }

    const workerRequest = { request, response, requestId };
    if (request.method === "POST" && url.pathname === "/pdf/initialize") {
      yield* handlePdfInitializeRequest(workerRequest, {
        enabledRunnerNames,
        startedRunnersByName,
        captureException,
        isStopping: () => stopping,
      });
      return;
    }

    if (
      request.method === "POST" &&
      url.pathname === "/internal/storage-quota"
    ) {
      yield* attempt(() =>
        handleStorageQuotaRequest(workerRequest, {
          captureException,
          executeStorageQuota,
        }),
      );
      return;
    }

    if (
      request.method === "POST" &&
      url.pathname === "/internal/model-catalog/refresh"
    ) {
      yield* attempt(() => handleModelCatalogRefresh(workerRequest));
      return;
    }

    if (request.method === "POST" && url.pathname === "/image/render") {
      yield* attempt(() =>
        handleImageRenderRequest(workerRequest, {
          captureException,
          imageRenderLogic,
        }),
      );
      return;
    }

    if (request.method === "POST" && url.pathname.startsWith("/run/")) {
      yield* handleRunRequest(
        { ...workerRequest, url },
        {
          enabledRunnerNames,
          startedRunnersByName,
          activeRuns,
          beginActive: () => idleSleep.beginActive(),
          isStopping: () => stopping,
        },
      );
      return;
    }

    if (!handleTranscriptionRequest) {
      sendJson(
        response,
        404,
        { error: "Not found" },
        { "x-request-id": requestId },
      );
      return;
    }
    // Gateways retain this prefix so a media URL cannot dispatch a worker route.
    if (url.pathname.startsWith("/transcription/")) {
      url.pathname = url.pathname.slice("/transcription".length);
    }
    response.setHeader("x-request-id", requestId);
    yield* attempt(() =>
      handleTranscriptionRequest(request, response, url, requestId),
    );
  });

  const answerRequest = Effect.fnUntraced(function* (
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ) {
    const requestId = request.headers["x-request-id"] || randomUUID();
    const requestUrl = request.url ?? "/";
    const baseUrl = `http://${request.headers.host ?? "127.0.0.1"}`;
    if (!URL.canParse(requestUrl, baseUrl)) {
      sendJson(
        response,
        400,
        { error: "Invalid request URL" },
        { "x-request-id": requestId },
      );
      return;
    }
    const url = new URL(requestUrl, baseUrl);
    const isHealthRequest =
      request.method === "GET" &&
      (url.pathname === "/ping" ||
        url.pathname === "/runners" ||
        url.pathname === "/transcription/ping");

    const endRequest = isHealthRequest ? undefined : idleSleep.beginActive();
    yield* handleHttpRequest(request, response, requestId, url).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          backendLogger.error("[background-workers] request failed", {
            error,
            requestId,
          });
          void captureException(error, {
            context: "background-workers.request",
            extras: { requestId: String(requestId) },
          });
          if (response.headersSent) response.destroy();
          else
            sendJson(
              response,
              500,
              { error: "Internal server error" },
              { "x-request-id": requestId },
            );
        }),
      ),
      Effect.ensuring(Effect.sync(() => endRequest?.())),
    );
  });

  const server = http.createServer((request, response) => {
    const answered = runBoundaryEffect(
      answerRequest(request, response),
    ).finally(() => {
      openRequests.delete(answered);
    });
    openRequests.add(answered);
  });

  const stopRunner = ({
    name,
    runner,
  }: {
    name: string;
    runner: Pick<BackgroundWorkerRunner, "stop">;
  }) =>
    attempt(async () => {
      stoppingRunners.add(name);
      await runner.stop?.();
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          backendLogger.error("[background-workers] runner stop failed", {
            error,
            name,
          });
        }),
      ),
      Effect.andThen(Effect.sync(() => stoppingRunners.delete(name))),
    );

  const closeServer = Effect.callback<void>((resume) => {
    server.close(() => resume(Effect.void));
    server.closeIdleConnections();
  });

  const releaseRuntime = Effect.gen(function* () {
    // All at the same time: while one runner drains, the others must not
    // start the work that still waits in them.
    yield* Effect.forEach(
      [
        ...startedRunners.toReversed(),
        ...(handleTranscriptionRequest
          ? [{ name: "transcription", runner: handleTranscriptionRequest }]
          : []),
      ],
      stopRunner,
      { concurrency: "unbounded", discard: true },
    );
    stopStep = "accepted work";
    yield* Fiber.awaitAll(activeRuns.keys());
    yield* Effect.promise(() => Promise.allSettled([startup, ...openRequests]));
    stopStep = "database pool";
    yield* Effect.promise(closeDirectSearchPgPool);
    stopStep = "process lock";
    // The next process may recover what is left from here on.
    yield* Scope.close(processLock, Exit.void);
    stopStep = "server";
    if (server.listening) yield* closeServer;
  });

  const stopRuntime = Effect.fnUntraced(function* (signal: string) {
    backendLogger.info("[background-workers] runtime stopping", {
      signal,
      startedRunnerCount: startedRunners.length,
    });
    // In its own fiber: the limit must also end the wait for a release that
    // cannot be interrupted, such as the end of a database session.
    const release = yield* Effect.forkDetach(releaseRuntime);
    yield* Fiber.join(release).pipe(
      Effect.timeoutOrElse({
        duration: STOP_LIMIT,
        // The exit of the process releases the rest, and the next start
        // recovers the items that are not done.
        orElse: () =>
          Effect.sync(() => {
            // The logger drops these fields. Runner names hold no user data,
            // but the path of a request can.
            console.error(
              "[background-workers] runtime stop reached its time limit",
              {
                step: stopStep,
                runners: [...stoppingRunners],
                runs: [...activeRuns.values()],
                openRequestCount: openRequests.size,
              },
            );
          }),
      }),
    );
  });

  const shutdown = (signal: string): Promise<void> => {
    stopping = true;
    idleSleep.stop();
    lifetime.abort();
    shutdownPromise ??= runBoundaryEffect(stopRuntime(signal)).catch(
      (error) => {
        backendLogger.error("[background-workers] runtime stop failed", {
          error,
        });
      },
    );
    return shutdownPromise;
  };

  await new Promise<void>((resolve, reject) => {
    const handleListenError = (error: Error) => {
      reject(error);
    };

    server.once("error", handleListenError);
    listenServerWithSocketActivation(
      server,
      {
        port,
        env: process.env,
        pid: process.pid,
      },
      (target) => {
        server.off("error", handleListenError);
        backendLogger.info(
          "[background-workers] health server listening",
          target.kind === "fd" ? { fd: target.fd } : { port: target.port },
        );
        resolve(undefined);
      },
    );
  });

  // Startup sweeps can submit media requests to this same listener.
  const address = server.address();
  if (address && typeof address === "object") {
    process.env.MEDIA_TRANSCRIPTION_SERVICE_URL ||= `http://127.0.0.1:${address.port}/transcribe`;
  }
  // Each signal can come two times: systemd signals the whole service, and the
  // launcher then its child. Without a listener the second one ends the drain.
  const handleSignal = (signal: string) => {
    void shutdown(signal).then(() => process.exit(0));
  };
  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);

  try {
    for (const runnerName of enabledRunnerNames) {
      const createRunner = backgroundRunnerFactories.get(runnerName);
      if (!createRunner)
        throw new Error(`Unknown background runner: ${runnerName}`);
      const runner = await createRunner(
        activityReporter ? { activity: activityReporter } : undefined,
      );
      if (stopping) return server;
      startedRunners.push({ name: runnerName, runner });
      startedRunnersByName.set(runnerName, runner);
    }
  } catch (error) {
    await shutdown("startup failed");
    throw error;
  }

  const reportStartError = (
    error: unknown,
    step: "predecessor wait" | "runner start",
    extras: { name?: string } = {},
  ) =>
    Effect.sync(() => {
      backendLogger.error(`[background-workers] ${step} failed`, {
        error,
        ...extras,
      });
      void captureException(error, {
        context: `background-workers.${step.replace(" ", "-")}`,
        ...(extras.name ? { extras: { runnerName: extras.name } } : {}),
      });
    });

  const startRunners = Effect.gen(function* () {
    if (options.waitForPredecessor) {
      // Recovery still skips each item that another process holds.
      yield* options.waitForPredecessor.pipe(
        Scope.provide(processLock),
        Effect.catch((error) => reportStartError(error, "predecessor wait")),
      );
    }
    for (const { name, runner } of startedRunners) {
      const endStart = idleSleep.beginActive();
      // One runner that cannot recover must not stop direct calls. A stop
      // waits for the start in progress, which can still use the database.
      yield* attempt(() => runner.start()).pipe(
        Effect.catch((error) =>
          reportStartError(error, "runner start", { name }),
        ),
        Effect.ensuring(Effect.sync(endStart)),
        Effect.uninterruptible,
      );
    }
  });

  idleSleep.start();
  startup = runBoundaryEffect(startRunners, {
    signal: lifetime.signal,
  }).catch((error) => {
    if (!isWorkerStop(error)) throw error;
  });

  backendLogger.info("[background-workers] runtime started", {
    availableRunnerNames,
    enabledRunnerNames,
    startedRunnerCount: startedRunners.length,
    ...(idleSleep.enabled ? { idleSleepMinutes: idleSleep.idleMinutes } : {}),
  });

  return server;
}
