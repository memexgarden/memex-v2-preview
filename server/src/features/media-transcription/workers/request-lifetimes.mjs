import { Effect } from "effect";
import { runBoundaryEffect } from "./boundary-effect.mjs";
import { sendRequestError } from "./http-messages.mjs";
import { closeSession, sessions } from "./session-state.mjs";
import { stopTranscriptionProgress } from "./transcription-progress.mjs";
import { attempt } from "./worker-effects.mjs";

// The owner process gives its whole stop 9 seconds.
const STOP_DRAIN_MS = 5 * 1000;

function sendStopping({ requestId, response }) {
  sendRequestError({
    error: "Media transcription is stopping",
    requestId,
    response,
    status: 503,
  });
}

/**
 * The work of the open requests. A caller that leaves ends the work of its
 * request, and the stop of the server ends the work of all requests.
 */
export function createRequestLifetimes() {
  const openRequests = new Map();
  let stopped = null;

  const waitForOpenRequests = Effect.suspend(() =>
    attempt(() => Promise.allSettled(openRequests.keys())),
  );

  const stopWork = (drainMs) =>
    Effect.gen(function* () {
      yield* waitForOpenRequests.pipe(Effect.timeoutOption(drainMs));
      for (const controller of openRequests.values()) {
        controller.abort();
      }
      yield* waitForOpenRequests;
      yield* Effect.forEach(
        [...sessions.values()],
        (session) => attempt(() => closeSession(session, "server stopping")),
        { concurrency: "unbounded", discard: true },
      );
      yield* stopTranscriptionProgress;
    });

  return {
    /** Runs the work of one request. `onFailure` answers when it fails. */
    async run({ onFailure, requestId, response, work }) {
      if (stopped) {
        sendStopping({ requestId, response });
        return;
      }

      const controller = new AbortController();
      const endWithCaller = () => {
        if (!response.writableFinished) controller.abort();
      };
      response.once("close", endWithCaller);
      const answered = runBoundaryEffect(work, { signal: controller.signal });
      openRequests.set(answered, controller);
      try {
        await answered;
      } catch (error) {
        if (!controller.signal.aborted) {
          onFailure(error);
        } else if (!response.destroyed && !response.headersSent) {
          sendStopping({ requestId, response });
        }
      } finally {
        openRequests.delete(answered);
        response.off("close", endWithCaller);
      }
    },
    /** Ends all work. Later calls get the same end. */
    stop({ drainMs = STOP_DRAIN_MS } = {}) {
      stopped ??= runBoundaryEffect(stopWork(drainMs));
      return stopped;
    },
  };
}
