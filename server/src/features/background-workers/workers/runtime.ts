import { backendLogger } from "../../core/live/backend-logger";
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
import { sendJson } from "./runtime-helpers";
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

// Installations keep these names in their saved settings after an update.
const RETIRED_RUNNER_NAMES = new Set([
  "chat-thread-indexing",
  "content-indexing-resume",
  "model-catalog-refresh",
]);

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
     * Resolves when the process that this one replaces has ended. Runners
     * start only then, so recovery sees all work that it left. Direct calls do
     * not wait for it.
     */
    waitForPredecessor?: (signal: AbortSignal) => Promise<void>;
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
  const handleModelCatalogRefresh = createModelCatalogRefreshRoute({
    captureException,
  });
  const availableRunnerNames = getAvailableBackgroundRunnerNames();
  const configuredRunnerNames = parseEnabledRunnerNames();
  const retiredRunnerNames = configuredRunnerNames.filter((name) =>
    RETIRED_RUNNER_NAMES.has(name),
  );
  if (retiredRunnerNames.length > 0)
    backendLogger.warn(
      `[background-workers] ENABLED_BACKGROUND_RUNNERS names runners that no longer exist: ${retiredRunnerNames.join(", ")}`,
    );
  const enabledRunnerNames = configuredRunnerNames.filter(
    (name) => !RETIRED_RUNNER_NAMES.has(name),
  );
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
  const activeRuns = new Set<Promise<unknown>>();
  const runnersWithPendingWork = new Set<string>();
  let stopping = false;
  let shutdownPromise: Promise<void> | null = null;
  const lifetime = new AbortController();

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
      void shutdown("idle-sleep").finally(() => {
        process.exit(0);
      });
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

  const handleHttpRequest = async (
    request: http.IncomingMessage,
    response: http.ServerResponse,
    requestId: string | string[],
    url: URL,
  ) => {
    if (stopping) {
      sendJson(
        response,
        503,
        {
          error: "Background workers are stopping",
        },
        { "x-request-id": requestId },
      );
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
      await handlePdfInitializeRequest(workerRequest, {
        enabledRunnerNames,
        startedRunnersByName,
        captureException,
      });
      return;
    }

    if (
      request.method === "POST" &&
      url.pathname === "/internal/storage-quota"
    ) {
      await handleStorageQuotaRequest(workerRequest, {
        captureException,
        executeStorageQuota,
      });
      return;
    }

    if (
      request.method === "POST" &&
      url.pathname === "/internal/model-catalog/refresh"
    ) {
      await handleModelCatalogRefresh(workerRequest);
      return;
    }

    if (request.method === "POST" && url.pathname === "/image/render") {
      await handleImageRenderRequest(workerRequest, {
        captureException,
        imageRenderLogic,
      });
      return;
    }

    if (request.method === "POST" && url.pathname.startsWith("/run/")) {
      await handleRunRequest(
        { ...workerRequest, url },
        {
          enabledRunnerNames,
          startedRunnersByName,
          activeRuns,
          beginActive: () => idleSleep.beginActive(),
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
    await handleTranscriptionRequest(request, response, url, requestId);
  };

  const server = http.createServer(async (request, response) => {
    const requestId = request.headers["x-request-id"] || randomUUID();
    const url = new URL(
      request.url ?? "/",
      `http://${request.headers.host ?? "127.0.0.1"}`,
    );
    const isHealthRequest =
      request.method === "GET" &&
      (url.pathname === "/ping" ||
        url.pathname === "/runners" ||
        url.pathname === "/transcription/ping");

    if (isHealthRequest) {
      await handleHttpRequest(request, response, requestId, url);
      return;
    }

    const endRequest = idleSleep.beginActive();
    try {
      await handleHttpRequest(request, response, requestId, url);
    } finally {
      endRequest();
    }
  });

  const shutdown = async (signal: string) => {
    if (shutdownPromise) {
      return shutdownPromise;
    }
    stopping = true;
    idleSleep.stop();

    shutdownPromise = (async () => {
      backendLogger.info("[background-workers] runtime stopping", {
        signal,
        startedRunnerCount: startedRunners.length,
      });

      for (const { name, runner } of startedRunners.toReversed()) {
        if (typeof runner.stop === "function") {
          try {
            await runner.stop();
          } catch (error) {
            backendLogger.error("[background-workers] runner stop failed", {
              error,
              name,
            });
          }
        }
      }

      await closeDirectSearchPgPool();
      // The next process may recover what is left from here on.
      lifetime.abort();

      if (server.listening) {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => {
            if (error) {
              reject(error);
              return;
            }
            resolve(undefined);
          });
          server.closeIdleConnections?.();
        });
      }
    })();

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
  try {
    for (const runnerName of enabledRunnerNames) {
      const createRunner = backgroundRunnerFactories.get(runnerName);
      if (!createRunner)
        throw new Error(`Unknown background runner: ${runnerName}`);
      const runner = await createRunner(
        activityReporter ? { activity: activityReporter } : undefined,
      );
      startedRunners.push({ name: runnerName, runner });
      startedRunnersByName.set(runnerName, runner);
    }
  } catch (error) {
    await shutdown("startup failed");
    throw error;
  }

  const startRunners = async () => {
    try {
      await options.waitForPredecessor?.(lifetime.signal);
    } catch (error) {
      if (stopping) return;
      // Recovery still skips each item that another process holds.
      backendLogger.error("[background-workers] predecessor wait failed", {
        error,
      });
      void captureException(error, {
        context: "background-workers.predecessor-wait",
      });
    }
    for (const { name, runner } of startedRunners) {
      if (stopping) return;
      try {
        await runner.start();
      } catch (error) {
        // One runner that cannot recover must not stop direct calls.
        backendLogger.error("[background-workers] runner start failed", {
          error,
          name,
        });
        void captureException(error, {
          context: "background-workers.runner-start",
          extras: { runnerName: name },
        });
      }
    }
  };

  const handleSignal = (signal: string) => {
    void shutdown(signal).finally(() => {
      process.exit(0);
    });
  };
  process.once("SIGINT", () => {
    handleSignal("SIGINT");
  });
  process.once("SIGTERM", () => {
    handleSignal("SIGTERM");
  });

  idleSleep.start();
  void startRunners();

  backendLogger.info("[background-workers] runtime started", {
    availableRunnerNames,
    enabledRunnerNames,
    startedRunnerCount: startedRunners.length,
    ...(idleSleep.enabled ? { idleSleepMinutes: idleSleep.idleMinutes } : {}),
  });

  return server;
}
