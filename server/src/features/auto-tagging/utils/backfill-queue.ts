import { Effect, Result } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { DATABASE_RETRY } from "../../core/utils/attempt";
import { getErrorMessage } from "../../core/utils/error-message";
import type {
  AutoTaggingBackfillQueueUpsertResult,
  AutoTaggingStorageInterface,
} from "../storage/types";

const QUEUE_WAIT_LIMIT_MS = 30_000;

type QueueParams = {
  deps: Pick<FunctionHandlerDeps, "services" | "storage">;
  rows: Parameters<AutoTaggingStorageInterface["upsertBackfillQueueRows"]>[0];
};

/**
 * One start at a time queues the items of a rule. A second one waits, finds
 * the rows of the first and takes them over, so no item is queued two times.
 */
export function queueBackfillRows(
  params: QueueParams,
): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown> {
  const { deps, rows } = params;
  const { workOwnership, backendSentry } = deps.services;
  const key = `auto-tagging-backfill-queue:${rows.userId}:${rows.ruleId}`;
  const write = writeRows(params);
  // The lock only prevents duplicates. Losing it must not lose the request.
  const writeWithoutLock = (error: unknown) => {
    backendSentry.captureException(error, {
      context: "auto-tagging-backfill:queue-lock",
      extras: { batchId: rows.batchId },
    });
    return write;
  };
  return Effect.gen(function* () {
    if (rows.candidates.length === 0) {
      return { queuedCount: 0, updatedCount: 0 };
    }
    const waitEnd = Date.now() + QUEUE_WAIT_LIMIT_MS;
    while (true) {
      const turn = yield* Effect.result(
        workOwnership.runIfFree(key, Effect.result(write)),
      );
      if (Result.isFailure(turn)) return yield* writeWithoutLock(turn.failure);
      if (turn.success.acquired) {
        return yield* Effect.fromResult(turn.success.result);
      }
      const wait = yield* Effect.result(
        workOwnership.waitUntilFree(key).pipe(
          Effect.as(true),
          Effect.timeoutOrElse({
            duration: Math.max(0, waitEnd - Date.now()),
            orElse: () => Effect.succeed(false),
          }),
        ),
      );
      if (Result.isFailure(wait)) return yield* writeWithoutLock(wait.failure);
      if (!wait.success) {
        return yield* Effect.fail(
          new Error(
            "Items for this auto-tagging rule are still being queued. Try again in a moment.",
          ),
        );
      }
    }
  });
}

/** A batch that is not complete is never started, so its rows must not wait. */
function writeRows({
  deps,
  rows,
}: QueueParams): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown> {
  const { batchId } = rows;
  const { autoTagging } = deps.storage;
  return autoTagging.upsertBackfillQueueRows(rows).pipe(
    Effect.tapError((error) =>
      Effect.promise(() => getErrorMessage(error)).pipe(
        Effect.flatMap((message) =>
          autoTagging.failQueuedBackfillRows({ batchId, message }),
        ),
        Effect.retry(DATABASE_RETRY),
        Effect.catch((cleanupError) =>
          Effect.sync(() =>
            deps.services.backendSentry.captureException(cleanupError, {
              context: "auto-tagging-backfill:queue-cleanup",
              extras: { batchId },
            }),
          ),
        ),
      ),
    ),
    Effect.uninterruptible,
  );
}
