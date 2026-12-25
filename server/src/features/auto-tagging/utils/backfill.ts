import { Effect } from "effect";
import type {
  EnqueueAutoTaggingBackfillInput,
  EnqueueAutoTaggingBackfillOutput,
  GetAutoTaggingBackfillEstimateInput,
  GetAutoTaggingBackfillEstimateOutput,
  ListAutoTaggingBackfillQueueInput,
  ListAutoTaggingBackfillQueueOutput,
} from "@app/common/features/auto-tagging/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { readEffect } from "../../core/utils/read-effect";
import type { AutoTaggingStorageInterface } from "../storage/types";
import {
  clampPositiveInteger,
  getBatchId,
  requireUserId,
  type BackfillSelection,
} from "./backfill-helpers";
import {
  estimateUsageMicros,
  resolveBackfillSelection,
} from "./backfill-selection";
import { startAutoTaggingBackfill } from "./backfill-start";

function estimateSelection(
  selection: BackfillSelection,
  userId: string,
  deps: FunctionHandlerDeps,
): Effect.Effect<GetAutoTaggingBackfillEstimateOutput, unknown> {
  return Effect.gen(function* () {
    const [estimate, remainingUsageMicros] = yield* Effect.all(
      [
        estimateUsageMicros({
          storage: deps.storage.autoTagging,
          contentBodies: deps.storage.contentBodies,
          userId,
          rule: selection.rule,
          candidates: selection.eligibleCandidates,
        }),
        readEffect(() =>
          deps.contentBillingWorkflow.getTotalRemainingUsageBalanceMicros(
            userId,
          ),
        ),
      ],
      { concurrency: "unbounded" },
    );
    return {
      nonSelectorCount: selection.nonSelectorCount,
      eligibleCount: selection.eligibleCandidates.length,
      alreadyTaggedCount: selection.alreadyTaggedCount,
      estimatedUsageMicros: estimate.estimatedUsageMicros,
      estimateKind: estimate.estimateKind,
      remainingUsageMicros,
      hasEnoughUsageBalance:
        remainingUsageMicros >= estimate.estimatedUsageMicros,
    };
  });
}

function queueRows(
  storage: AutoTaggingStorageInterface,
  rows: Parameters<AutoTaggingStorageInterface["upsertBackfillQueueRows"]>[0],
) {
  return Effect.tryPromise({
    try: () => storage.upsertBackfillQueueRows(rows),
    catch: (error) => error,
  });
}

export function getAutoTaggingBackfillEstimate(
  input: GetAutoTaggingBackfillEstimateInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<GetAutoTaggingBackfillEstimateOutput, unknown> {
  return Effect.gen(function* () {
    const userId = yield* Effect.try({
      try: () => requireUserId(deps),
      catch: (error) => error,
    });
    const selection = yield* resolveBackfillSelection({
      storage: deps.storage.autoTagging,
      userId,
      input,
      qdrant: deps.storage.searchQdrant,
    });
    return yield* estimateSelection(selection, userId, deps);
  });
}

export function enqueueAutoTaggingBackfill(
  input: EnqueueAutoTaggingBackfillInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<EnqueueAutoTaggingBackfillOutput, unknown> {
  return Effect.gen(function* () {
    const userId = yield* Effect.try({
      try: () => requireUserId(deps),
      catch: (error) => error,
    });
    const storage = deps.storage.autoTagging;
    const selection = yield* resolveBackfillSelection({
      storage,
      userId,
      input: { rule_id: input.rule_id, target: input.target },
      qdrant: deps.storage.searchQdrant,
    });
    const { rule } = selection;
    if (!rule) {
      return yield* Effect.fail(new Error("Auto-tagging rule is required"));
    }

    const estimate = yield* estimateSelection(selection, userId, deps);
    const batchId = getBatchId();
    const { queuedCount, updatedCount } = yield* queueRows(storage, {
      userId,
      ruleId: rule.id,
      target: selection.target,
      batchId,
      candidates: selection.eligibleCandidates,
    });
    const isStarted =
      queuedCount + updatedCount === 0 ||
      (yield* startAutoTaggingBackfill({ deps, batchId }));

    return {
      success: isStarted,
      batchId,
      queuedCount,
      updatedCount,
      skippedAlreadyTaggedCount: selection.alreadyTaggedCount,
      estimate,
    };
  });
}

/**
 * Queues eligible items for each enabled rule, with one row per item and rule.
 * A relevance rule can still queue an item with all its tags when the
 * classification is missing or has a different revision.
 */
export function enqueueAutoTaggingBackfillForContentEntities(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  contentEntityIds: string[];
}): Effect.Effect<
  {
    ruleCount: number;
    eligibleCount: number;
    queuedCount: number;
    updatedCount: number;
    skippedAlreadyTaggedCount: number;
  },
  unknown
> {
  const { deps, userId, contentEntityIds } = params;
  const storage = deps.storage.autoTagging;
  return Effect.gen(function* () {
    const result = {
      ruleCount: 0,
      eligibleCount: 0,
      queuedCount: 0,
      updatedCount: 0,
      skippedAlreadyTaggedCount: 0,
    };
    if (contentEntityIds.length === 0) {
      return result;
    }

    const rules = yield* storage.getActiveRules(userId);
    result.ruleCount = rules.length;
    for (const rule of rules) {
      const selection = yield* resolveBackfillSelection({
        storage,
        userId,
        input: {
          rule_id: rule.id,
          target: {
            type: "content_entities",
            content_entity_ids: contentEntityIds,
          },
        },
        qdrant: deps.storage.searchQdrant,
      });
      if (!selection.rule) {
        continue;
      }
      result.eligibleCount += selection.eligibleCandidates.length;
      result.skippedAlreadyTaggedCount += selection.alreadyTaggedCount;
      const batchId = getBatchId();
      const { queuedCount, updatedCount } = yield* queueRows(storage, {
        userId,
        ruleId: selection.rule.id,
        target: selection.target,
        batchId,
        candidates: selection.eligibleCandidates,
      });
      if (queuedCount + updatedCount === 0) continue;
      // A backfill that did not start has closed its items as failed.
      if (yield* startAutoTaggingBackfill({ deps, batchId })) {
        result.queuedCount += queuedCount;
        result.updatedCount += updatedCount;
      }
    }

    return result;
  });
}

export function listAutoTaggingBackfillQueue(
  input: ListAutoTaggingBackfillQueueInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<ListAutoTaggingBackfillQueueOutput, unknown> {
  return Effect.gen(function* () {
    const userId = yield* Effect.try({
      try: () => requireUserId(deps),
      catch: (error) => error,
    });
    const storage = deps.storage.autoTagging;
    const limit = clampPositiveInteger(input.limit, 50, 50);
    const items = yield* storage.listBackfillQueue({
      userId,
      limit: limit + 1,
      offset: Math.max(0, Math.floor(input.offset ?? 0)),
      includeCompleted: input.includeCompleted ?? true,
    });
    const pageItems = items.slice(0, limit);

    return {
      items: pageItems,
      hasNextPage: items.length > limit,
      summary: pageItems.reduce(
        (summary, item) => {
          summary.total += 1;
          if (item.overallStatus === "queued") summary.queued += 1;
          else if (item.overallStatus === "running") summary.running += 1;
          else if (item.overallStatus === "completed") summary.completed += 1;
          else summary.failed += 1;
          return summary;
        },
        { queued: 0, running: 0, completed: 0, failed: 0, total: 0 },
      ),
    };
  });
}
