import { backendLogger } from "../../core/live/backend-logger";
import type { BackgroundWorkerRunner } from "../types";
import {
  isAuthorizedBearer,
  readJsonBody,
  resolveBackgroundWorkerAuthToken,
  sendJson,
  type BackgroundWorkerRequest,
} from "./runtime-helpers";
import {
  isWorkerJobInterruptedError,
  type ClaimedJobTracker,
} from "./worker-scopes";

export async function handleRunRequest(
  { request, response, requestId, url }: BackgroundWorkerRequest & { url: URL },
  deps: {
    enabledRunnerNames: string[];
    startedRunnersByName: ReadonlyMap<string, BackgroundWorkerRunner>;
    /** Tracks claimed background jobs in per-job Effect scopes. */
    activeRuns: ClaimedJobTracker;
    beginActive: () => () => void;
  },
) {
  const expectedToken = resolveBackgroundWorkerAuthToken();
  if (!isAuthorizedBearer(request, expectedToken)) {
    backendLogger.warn("[background-workers] unauthorized run request", {
      path: url.pathname,
      requestId,
    });
    sendJson(
      response,
      401,
      { error: "Unauthorized" },
      { "x-request-id": requestId },
    );
    return;
  }

  const runnerName = url.pathname.slice("/run/".length).trim();
  const runner = deps.startedRunnersByName.get(runnerName);

  if (!runner) {
    backendLogger.warn("[background-workers] run request for disabled runner", {
      enabledRunnerNames: deps.enabledRunnerNames,
      requestId,
      runnerName,
    });
    sendJson(
      response,
      404,
      {
        error: `Runner not enabled: ${runnerName}`,
        enabledRunnerNames: deps.enabledRunnerNames,
      },
      { "x-request-id": requestId },
    );
    return;
  }

  let payload: unknown = {};
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    backendLogger.warn("[background-workers] invalid run payload", {
      error,
      requestId,
      runnerName,
    });
    sendJson(
      response,
      400,
      {
        error: error instanceof Error ? error.message : String(error),
      },
      { "x-request-id": requestId },
    );
    return;
  }

  const waitForCompletion = url.searchParams.get("wait") === "true";
  backendLogger.info("[background-workers] run request accepted", {
    activeRuns: deps.activeRuns.size,
    requestId,
    runnerName,
    waitForCompletion,
  });

  if (waitForCompletion) {
    try {
      // Client disconnects do not own the worker job; run it in its own scope.
      const result = await deps.activeRuns.runPromise(() =>
        runner.run(payload),
      );
      backendLogger.info("[background-workers] run request completed", {
        requestId,
        runnerName,
      });
      if (!response.writableEnded && !response.destroyed) {
        sendJson(
          response,
          200,
          {
            ok: true,
            runnerName,
            result,
          },
          { "x-request-id": requestId },
        );
      }
    } catch (error) {
      if (!response.writableEnded && !response.destroyed) {
        sendJson(
          response,
          isWorkerJobInterruptedError(error) ? 503 : 500,
          {
            error: error instanceof Error ? error.message : String(error),
            runnerName,
          },
          { "x-request-id": requestId },
        );
      }
    }
    return;
  }

  const endAsyncRun = deps.beginActive();
  const runPromise = deps.activeRuns.runPromise(() => runner.run(payload));
  void runPromise
    .catch((error) => {
      backendLogger.error("[background-workers] runner execution failed", {
        error,
        requestId,
        runnerName,
      });
    })
    .finally(() => {
      endAsyncRun();
    });

  sendJson(
    response,
    202,
    {
      accepted: true,
      mode: "async",
      runnerName,
      activeRuns: deps.activeRuns.size,
    },
    { "x-request-id": requestId },
  );
}
