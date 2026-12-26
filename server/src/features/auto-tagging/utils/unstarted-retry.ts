import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { AutoTaggingUnstartedItem } from "../storage/types";
import { getBatchId } from "./backfill-helpers";
import { resolveBackfillSelection } from "./backfill-selection";
import { startAutoTaggingBackfill } from "./backfill-start";

/**
 * Queues items whose workers did not start, each for its own rule and page.
 * The queue decides again which items are still open, so `items` can be old.
 */
export function retryUnstartedBackfillItems(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  items: AutoTaggingUnstartedItem[];
}): Effect.Effect<{ queuedCount: number }, unknown> {
  const { deps, userId, items } = params;
  const storage = deps.storage.autoTagging;
  return Effect.gen(function* () {
    let queuedCount = 0;
    if (items.length === 0) return { queuedCount };
    const itemsByRule = Map.groupBy(items, (item) => item.ruleId);
    const queue =
      yield* deps.autoTaggingWorkflow.createBackfillQueueLogic(deps);
    for (const { id: ruleId } of yield* storage.getActiveRules(userId)) {
      const ruleItems = itemsByRule.get(ruleId);
      if (!ruleItems) continue;
      const { target, eligibleCandidates } = yield* resolveBackfillSelection({
        storage,
        userId,
        input: {
          rule_id: ruleId,
          target: {
            type: "content_entities",
            content_entity_ids: [
              ...new Set(ruleItems.map((item) => item.contentEntityId)),
            ],
          },
        },
        qdrant: deps.storage.searchQdrant,
      });
      const batchId = getBatchId();
      const queued = yield* queue.queueUnstartedRows({
        userId,
        ruleId,
        target,
        batchId,
        candidates: eligibleCandidates,
        itemIds: ruleItems.map((item) => item.id),
      });
      if (queued.queuedCount === 0) continue;
      // A backfill that did not start has closed its items as failed.
      if (yield* startAutoTaggingBackfill({ deps, batchId })) {
        queuedCount += queued.queuedCount;
      }
    }
    return { queuedCount };
  });
}
