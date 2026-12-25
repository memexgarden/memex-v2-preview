import { Effect } from "effect";
import {
  ExecutionAlreadyTerminalError,
  ExecutionStatusChangedError,
  SessionBusyError,
} from "../../core/utils/execution-state-errors";
import { untilAborted } from "../../core/utils/attempt";
import { sleepUnrefEffect } from "../../core/utils/runtime-scope";
import type {
  AiRuntimeEncryptedConnectionCredential,
  AiRuntimeStorageInterface,
  StartExecutionAttemptParams,
} from "../../provider-state/types";
import {
  endAbandonedExecution,
  type AbandonedExecutionStorage,
} from "./abandoned-execution";
import { EXECUTION_CANCELLED, STOPPABLE_STATUSES } from "./execution-limits";

const CHECK_INTERVAL_MS = 1_000;

/** More than the lease of a dead process, which lasts 30 seconds. */
const MAX_CHECKS = 40;

/** Saves the Stop of a run that is not in this process. */
export function saveStop(
  storage: Pick<AiRuntimeStorageInterface, "updateExecution">,
  run: { userId: string; executionId: string },
): Effect.Effect<void, unknown> {
  return storage
    .updateExecution({
      ...run,
      status: "cancelled",
      error: EXECUTION_CANCELLED,
      expectedStatuses: STOPPABLE_STATUSES,
    })
    .pipe(
      // The run ended in the meantime.
      Effect.mapError((error) =>
        error instanceof ExecutionStatusChangedError
          ? new ExecutionAlreadyTerminalError()
          : error,
      ),
    );
}

/**
 * Saves the partial answer of a stopped run whose process is dead. Only the end
 * of the lease shows this, so a live process has time to do it itself.
 */
export function endStoppedExecution(
  storage: AbandonedExecutionStorage,
  target: { userId: string; sessionId: string },
): Effect.Effect<void> {
  return Effect.gen(function* () {
    for (let check = 0; check < MAX_CHECKS; check += 1) {
      yield* sleepUnrefEffect(CHECK_INTERVAL_MS);
      const ended = yield* Effect.result(
        endAbandonedExecution(storage, { ...target, stopped: true }),
      );
      if (ended._tag === "Success") {
        if (ended.success) return;
      } else {
        const error = ended.failure;
        console.error("Stopped provider run could not be ended", {
          sessionId: target.sessionId,
          errorType: error instanceof Error ? error.name : typeof error,
        });
      }
    }
  });
}

/**
 * Starts an attempt. A stopped run can still hold the session, so this waits
 * until its process gives the session back or is dead.
 */
export function startWhenSessionIsFree(
  storage: AbandonedExecutionStorage &
    Pick<AiRuntimeStorageInterface, "startExecutionAttempt">,
  params: StartExecutionAttemptParams & { signal: AbortSignal },
): Effect.Effect<AiRuntimeEncryptedConnectionCredential, unknown> {
  const { signal, ...start } = params;
  const { userId, sessionId } = start;
  return Effect.gen(function* () {
    for (let check = 0; ; check += 1) {
      const started = yield* Effect.result(
        storage.startExecutionAttempt(start),
      );
      if (started._tag === "Success") return started.success;
      const error = started.failure;
      if (!(error instanceof SessionBusyError) || check === MAX_CHECKS) {
        return yield* Effect.fail(error);
      }
      yield* untilAborted(signal, sleepUnrefEffect(CHECK_INTERVAL_MS));
      yield* endAbandonedExecution(storage, {
        userId,
        sessionId,
        stopped: true,
      });
    }
  });
}
