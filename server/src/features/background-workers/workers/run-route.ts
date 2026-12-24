import { Effect, type Fiber } from "effect";
import { backendLogger } from "../../core/live/backend-logger";
import { attempt } from "../../core/utils/attempt";
import { isWorkerStop } from "../../core/utils/direct-work";
import type { BackgroundWorkerRunner } from "../types";
import {
  isAuthorizedBearer,
  readJsonBody,
  resolveBackgroundWorkerAuthToken,
  sendJson,
  sendStopping,
  type BackgroundWorkerRequest,
} from "./runtime-helpers";

export const handleRunRequest = Effect.fnUntraced(function* (
  { request, response, requestId, url }: BackgroundWorkerRequest & { url: URL },
  deps: {
    enabledRunnerNames: string[];
    startedRunnersByName: ReadonlyMap<string, BackgroundWorkerRunner>;
    /** The background jobs that keep the runtime awake, with their runner. */
    activeRuns: Map<Fiber.Fiber<void>, string>;
    beginActive: () => () => void;
    isStopping: () => boolean;
  },
) {
  const headers = { "x-request-id": requestId };
  const expectedToken = resolveBackgroundWorkerAuthToken();
  if (!isAuthorizedBearer(request, expectedToken)) {
    backendLogger.warn("[background-workers] unauthorized run request", {
      path: url.pathname,
      requestId,
    });
    sendJson(response, 401, { error: "Unauthorized" }, headers);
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
      headers,
    );
    return;
  }

  const body = yield* attempt(() => readJsonBody(request)).pipe(
    Effect.map((payload) => ({ payload })),
    Effect.catch((error) =>
      Effect.sync(() => {
        backendLogger.warn("[background-workers] invalid run payload", {
          error,
          requestId,
          runnerName,
        });
        sendJson(
          response,
          400,
          { error: error instanceof Error ? error.message : String(error) },
          headers,
        );
        return null;
      }),
    ),
  );
  if (!body) return;

  // The stop can come while the body still arrives.
  if (deps.isStopping()) {
    sendStopping({ response, requestId });
    return;
  }

  const waitForCompletion = url.searchParams.get("wait") === "true";
  backendLogger.info("[background-workers] run request accepted", {
    activeRuns: deps.activeRuns.size,
    requestId,
    runnerName,
    waitForCompletion,
  });
  const run = attempt(() => runner.run(body.payload));

  if (waitForCompletion) {
    yield* run.pipe(
      Effect.map((result) => {
        backendLogger.info("[background-workers] run request completed", {
          requestId,
          runnerName,
        });
        sendJson(response, 200, { ok: true, runnerName, result }, headers);
      }),
      Effect.catch((error) =>
        Effect.sync(() =>
          sendJson(
            response,
            isWorkerStop(error) ? 503 : 500,
            {
              error: error instanceof Error ? error.message : String(error),
              runnerName,
            },
            headers,
          ),
        ),
      ),
    );
    return;
  }

  const endAsyncRun = deps.beginActive();
  // Detached: the run goes on after its request has its answer.
  const activeRun = yield* run.pipe(
    Effect.asVoid,
    Effect.catch((error) =>
      Effect.sync(() => {
        if (isWorkerStop(error)) {
          backendLogger.info("[background-workers] runner execution stopped", {
            requestId,
            runnerName,
          });
          return;
        }
        backendLogger.error("[background-workers] runner execution failed", {
          error,
          requestId,
          runnerName,
        });
      }),
    ),
    Effect.forkDetach({ startImmediately: true }),
  );
  deps.activeRuns.set(activeRun, runnerName);
  sendJson(
    response,
    202,
    {
      accepted: true,
      mode: "async",
      runnerName,
      activeRuns: deps.activeRuns.size,
    },
    headers,
  );
  // Called at once for a run that has already ended.
  activeRun.addObserver(() => {
    deps.activeRuns.delete(activeRun);
    endAsyncRun();
  });
});
