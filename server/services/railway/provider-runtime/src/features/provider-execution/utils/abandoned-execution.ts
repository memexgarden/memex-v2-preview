import { Effect } from "effect";
import type { AiExecution, AiExecutionEvent } from "../../core/types";
import { ExecutionStatusChangedError } from "../../core/utils/execution-state-errors";
import type {
  AbandonedExecutionTarget,
  AiRuntimeStorageInterface,
} from "../../provider-state/types";
import {
  getPreparedSourceEffects,
  mergeExecutionStateChanges,
} from "./execution-coordinator-helpers";
import { EXECUTION_CANCELLED, STOPPABLE_STATUSES } from "./execution-limits";
import { LEASE_LOST_EVENT_ID, SessionLeaseLostError } from "./session-lease";

/** What the readers of the run had received when its process ended. */
function readStoredAnswer(events: AiExecutionEvent[]) {
  let text = "";
  let reasoning = "";
  for (const event of events) {
    if (event.type === "message_delta") text += event.text;
    if (event.type === "message_reset") text = "";
    if (event.type === "message_completed") text = event.text;
    if (event.type === "reasoning_delta") reasoning += event.text;
  }
  return { text, reasoning };
}

export type AbandonedExecutionStorage = Pick<
  AiRuntimeStorageInterface,
  | "appendEvent"
  | "cancelPendingApprovals"
  | "claimAbandonedExecution"
  | "listEvents"
  | "persistChatExecution"
  | "releaseSessionLease"
  | "updateExecution"
>;

/**
 * Ends the run that a dead process left in a session, and keeps its partial
 * answer. Gives false when no such run exists or when its owner can be alive.
 * The status changes last, so that the next message repeats an unfinished end.
 */
export function endAbandonedExecution(
  storage: AbandonedExecutionStorage,
  target: AbandonedExecutionTarget,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const claim = yield* storage.claimAbandonedExecution(target);
    if (!claim) return false;
    const { execution, session, leaseToken } = claim;
    const { id: executionId, userId } = execution;
    const events = yield* storage.listEvents(userId, executionId, 0);
    const completed = events.find((event) => event.type === "completed");
    let outcome: Pick<AiExecution, "status" | "error" | "result">;
    if (completed) {
      // Only the status was missing: the chat already has the whole answer.
      outcome = { status: "completed", result: completed.result };
    } else {
      const isStopped = execution.status === "cancelled";
      const error: NonNullable<AiExecution["error"]> = isStopped
        ? EXECUTION_CANCELLED
        : {
            code: "internal_error",
            message: new SessionLeaseLostError().message,
            retryable: false,
          };
      outcome = { status: isStopped ? "cancelled" : "interrupted", error };
      // The process of a stopped run can end after it reported the Stop.
      if (!events.some((event) => event.type === "error")) {
        yield* storage.appendEvent({
          execution,
          payload: { type: "error", error },
          providerEventId: LEASE_LOST_EVENT_ID,
        });
      }
      const chat = {
        execution,
        session,
        committedStateGeneration: session.stateGeneration,
        nativeSessionId: session.nativeSessionId,
      };
      if (execution.status === "queued") {
        // The process can end before it saved the user's message.
        yield* storage.persistChatExecution({
          ...chat,
          assistantText: "",
          persistencePhase: "initial",
        });
      }
      const answer = readStoredAnswer(events);
      yield* storage.persistChatExecution({
        ...chat,
        execution: { ...execution, ...outcome },
        assistantText: answer.text,
        reasoningText: answer.reasoning,
        persistencePhase: "final",
        sourceEffects: events.reduce(
          (effects, event) =>
            event.type === "source_effect"
              ? mergeExecutionStateChanges(effects, event.effect)
              : effects,
          getPreparedSourceEffects(execution),
        ),
      });
    }
    yield* storage.cancelPendingApprovals(userId, executionId);
    // The run still blocks new ones here, so none can meet this lease.
    yield* storage.releaseSessionLease({ sessionId: session.id, leaseToken });
    yield* storage
      .updateExecution({
        userId,
        executionId,
        ...outcome,
        expectedStatuses: STOPPABLE_STATUSES,
      })
      .pipe(
        // A Stop ended the run in the meantime.
        Effect.catchIf(
          (error) => error instanceof ExecutionStatusChangedError,
          () => Effect.void,
        ),
      );
    console.warn("[provider-runtime] abandoned_execution_ended", {
      executionId,
      status: outcome.status,
    });
    return true;
  });
}
