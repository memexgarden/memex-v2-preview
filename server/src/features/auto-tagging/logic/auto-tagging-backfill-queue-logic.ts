import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { DATABASE_RETRY } from "../../core/utils/attempt";
import { getErrorMessage } from "../../core/utils/error-message";
import { selectUnstartedPageIds } from "../utils/unstarted-items";
import type { AutoTaggingBackfillQueueUpsertResult } from "../storage/types";
import type {
  AutoTaggingBackfillQueueLogicInterface,
  AutoTaggingBackfillQueueRows,
} from "../types";

const QUEUE_WAIT_LIMIT_MS = 30_000;

type AutoTaggingBackfillQueueLogicDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "autoTagging">;
  services: Pick<
    FunctionHandlerDeps["services"],
    "workOwnership" | "backendSentry"
  >;
};

export class AutoTaggingBackfillQueueLogic
  extends Logic<AutoTaggingBackfillQueueLogicDeps, Record<string, never>>
  implements AutoTaggingBackfillQueueLogicInterface
{
  constructor(deps: AutoTaggingBackfillQueueLogicDeps) {
    super({ deps, initialState: {} });
  }

  /**
   * One start at a time queues the items of a rule. A second one waits, finds
   * the rows of the first and takes them over, so no item is queued two times.
   */
  queueRows(
    rows: AutoTaggingBackfillQueueRows,
  ): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown> {
    return this.runInTurn(rows, this.writeRows(rows));
  }

  /**
   * Selects inside the turn, so no other start can queue an item in between.
   * A save does not take turns. One that begins to tag between the read and
   * the write can still tag the page together with the backfill.
   */
  queueUnstartedRows({
    itemIds,
    ...rows
  }: AutoTaggingBackfillQueueRows & {
    itemIds: string[];
  }): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown> {
    const { autoTagging } = this.deps.storage;
    return this.runInTurn(
      rows,
      Effect.gen({ self: this }, function* () {
        const runs = yield* autoTagging.listAutoTaggingRuns({
          userId: rows.userId,
          contentEntityIds: rows.candidates.map(
            (candidate) => candidate.contentEntityId,
          ),
        });
        const pageIds = selectUnstartedPageIds({
          runs,
          itemIds: new Set(itemIds),
          ruleId: rows.ruleId,
          now: Date.now(),
        });
        return yield* this.writeRows({
          ...rows,
          candidates: rows.candidates.filter((candidate) =>
            pageIds.has(candidate.contentEntityId),
          ),
        });
      }),
    );
  }

  private runInTurn(
    rows: AutoTaggingBackfillQueueRows,
    write: Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown>,
  ): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown> {
    const { workOwnership } = this.deps.services;
    const key = `auto-tagging-backfill-queue:${rows.userId}:${rows.ruleId}`;
    return Effect.gen(function* () {
      if (rows.candidates.length === 0) {
        return { queuedCount: 0, updatedCount: 0 };
      }
      const waitEnd = Date.now() + QUEUE_WAIT_LIMIT_MS;
      while (true) {
        const turn = yield* workOwnership.runIfFree(key, write);
        if (turn.acquired) return turn.result;
        yield* workOwnership.waitUntilFree(key).pipe(
          Effect.timeoutOrElse({
            duration: Math.max(0, waitEnd - Date.now()),
            orElse: () =>
              Effect.fail(
                new Error(
                  "Items for this auto-tagging rule are still being queued. Try again in a moment.",
                ),
              ),
          }),
        );
      }
    });
  }

  /** A batch that is not complete is never started, so its rows must not wait. */
  private writeRows(
    rows: AutoTaggingBackfillQueueRows,
  ): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown> {
    const { batchId } = rows;
    const { autoTagging } = this.deps.storage;
    const { backendSentry } = this.deps.services;
    return autoTagging.upsertBackfillQueueRows(rows).pipe(
      Effect.tapError((error) =>
        Effect.promise(() => getErrorMessage(error)).pipe(
          Effect.flatMap((message) =>
            autoTagging.failQueuedBackfillRows({ batchId, message }),
          ),
          Effect.retry(DATABASE_RETRY),
          Effect.catch((cleanupError) =>
            Effect.sync(() =>
              backendSentry.captureException(cleanupError, {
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
}
