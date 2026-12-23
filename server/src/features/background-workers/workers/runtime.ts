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
import { handlePdfInitializeRequest } from "./pdf-initialize-route";
import { installBackgroundWorkerProcessErrorHandlers } from "./process-error-handlers";
import { handleRunRequest } from "./run-route";
import { createBackgroundWorkersRuntimeDependencies } from "./runtime-dependencies";
import { closeDirectSearchPgPool, sendJson } from "./runtime-helpers";
import { handleStorageQuotaRequest } from "./storage-quota-route";
import { createClaimedJobTracker, createWorkerScope } from "./worker-scopes";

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

type SignalEmitterLike = {
  once(event: "SIGINT" | "SIGTERM", listener: () => void): unknown;
  off(event: "SIGINT" | "SIGTERM", listener: () => void): unknown;
};

export interface BackgroundWorkersRuntimeOptions {
  port?: number;
  processSignals?: SignalEmitterLike;
  onExit?: (code: number) => void;
}

export interface BackgroundWorkersRuntimeHandle {
  readonly server: http.Server;
  readonly shutdown: (signal?: string) => Promise<void>;
  readonly isStopping: () => boolean;
  readonly getActiveRunCount: () => number;
}

export async function createBackgroundWorkersRuntime(
  options: BackgroundWorkersRuntimeOptions = {},
): Promise<BackgroundWorkersRuntimeHandle> {
  const port = options.port ?? PORT;
  const processSignals = options.processSignals ?? process;
  const onExit = options.onExit ?? ((code: number) => process.exit(code));
  const {
    captureException,
    loadTranscriptionHandler,
    createImageRenderLogic,
    executeStorageQuota,
  } = createBackgroundWorkersRuntimeDependencies();
  installBackgroundWorkerProcessErrorHandlers({ captureException });
  const handleTranscriptionRequest = await loadTranscriptionHandler();
  const imageRenderLogic = createImageRenderLogic();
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

  const processScope = createWorkerScope();
  const activeRuns = createClaimedJobTracker();
  const startedRunners: Array<{
    name: string;
    runner: BackgroundWorkerRunner;
  }> = [];
  const startedRunnersByName = new Map<string, BackgroundWorkerRunner>();
  const runnersWithPendingWork = new Set<string>();
  let shutdownPromise: Promise<void> | null = null;
  let detachSignals = () => {};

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
        onExit(0);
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
    if (processScope.isStopping) {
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

  const shutdown = async (signal = "shutdown") => {
    if (shutdownPromise) {
      return shutdownPromise;
    }
    shutdownPromise = (async () => {
      backendLogger.info("[background-workers] runtime stopping", {
        signal,
        startedRunnerCount: startedRunners.length,
      });
      await processScope.close();
    })();
    return shutdownPromise;
  };

  // Register process-scope resources in startup order so LIFO teardown stops
  // idle checks and signals, stops runners in reverse order, drains active
  // job scopes, closes the direct PG pool, and closes the HTTP server last.
  await processScope.registerFinalizer(async () => {
    if (!server.listening) {
      return;
    }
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
  });
  await processScope.registerFinalizer(closeDirectSearchPgPool);
  await processScope.registerFinalizer(() => activeRuns.drain());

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
      await processScope.registerFinalizer(
        async () => {
          if (typeof runner.stop === "function") {
            await runner.stop();
          }
        },
        (error) => {
          backendLogger.error("[background-workers] runner stop failed", {
            error,
            name: runnerName,
          });
        },
      );
      await runner.start();
      startedRunnersByName.set(runnerName, runner);
    }
  } catch (error) {
    await shutdown("startup failed");
    throw error;
  }

  const handleSignal = (signal: string) => {
    void shutdown(signal).finally(() => {
      onExit(0);
    });
  };
  const onSigint = () => {
    handleSignal("SIGINT");
  };
  const onSigterm = () => {
    handleSignal("SIGTERM");
  };
  processSignals.once("SIGINT", onSigint);
  processSignals.once("SIGTERM", onSigterm);
  detachSignals = () => {
    processSignals.off("SIGINT", onSigint);
    processSignals.off("SIGTERM", onSigterm);
  };
  processScope.registerSyncFinalizer(detachSignals);

  processScope.registerSyncFinalizer(() => {
    idleSleep.stop();
  });
  server.once("close", () => {
    idleSleep.stop();
    detachSignals();
  });

  idleSleep.start();

  backendLogger.info("[background-workers] runtime started", {
    availableRunnerNames,
    enabledRunnerNames,
    startedRunnerCount: startedRunners.length,
    ...(idleSleep.enabled ? { idleSleepMinutes: idleSleep.idleMinutes } : {}),
  });

  return {
    server,
    shutdown,
    isStopping: () => processScope.isStopping,
    getActiveRunCount: () => activeRuns.size,
  };
}

export async function startBackgroundWorkersRuntime(port = PORT) {
  const runtime = await createBackgroundWorkersRuntime({ port });
  return runtime.server;
}
