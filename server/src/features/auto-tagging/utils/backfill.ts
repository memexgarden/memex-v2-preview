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
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";
import {
  clampPositiveInteger,
  getBatchId,
  requireUserId,
} from "./backfill-helpers";
import {
  estimateUsageMicros,
  resolveBackfillSelection,
} from "./backfill-selection";
import { startAutoTaggingBackfill } from "./backfill-start";

export function getAutoTaggingBackfillEstimate(
  input: GetAutoTaggingBackfillEstimateInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<GetAutoTaggingBackfillEstimateOutput, unknown> {
  return Effect.gen(function* () {
    const userId = yield* Effect.try({
      try: () => requireUserId(deps),
      catch: (error) => error,
    });
    const storage = deps.storage.autoTagging;
    const selection = yield* resolveBackfillSelection({
      storage,
      userId,
      input,
      qdrant: deps.storage.searchQdrant,
    });
    const [estimate, remainingUsageMicros] = yield* Effect.all(
      [
        estimateUsageMicros({
          storage,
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

export async function enqueueAutoTaggingBackfill(
  input: EnqueueAutoTaggingBackfillInput,
  deps: FunctionHandlerDeps,
): Promise<EnqueueAutoTaggingBackfillOutput> {
  const userId = requireUserId(deps);
  const storage = deps.storage.autoTagging;
  const estimateInput: GetAutoTaggingBackfillEstimateInput = {
    rule_id: input.rule_id,
    target: input.target,
  };
  const selection = await runBoundaryEffect(
    resolveBackfillSelection({
      storage,
      userId,
      input: estimateInput,
      qdrant: deps.storage.searchQdrant,
    }),
  );
  if (!selection.rule) {
    throw new Error("Auto-tagging rule is required");
  }

  const [estimate, remainingUsageMicros] = await Promise.all([
    runBoundaryEffect(
      estimateUsageMicros({
        storage,
        contentBodies: deps.storage.contentBodies,
        userId,
        rule: selection.rule,
        candidates: selection.eligibleCandidates,
      }),
    ),
    deps.contentBillingWorkflow.getTotalRemainingUsageBalanceMicros(userId),
  ]);
  const batchId = getBatchId();
  const queueResult = await storage.upsertBackfillQueueRows({
    userId,
    ruleId: selection.rule.id,
    target: selection.target,
    batchId,
    candidates: selection.eligibleCandidates,
  });
  const isStarted =
    queueResult.queuedCount + queueResult.updatedCount === 0 ||
    (await runBoundaryEffect(startAutoTaggingBackfill({ deps, batchId })));

  return {
    success: isStarted,
    batchId,
    queuedCount: queueResult.queuedCount,
    updatedCount: queueResult.updatedCount,
    skippedAlreadyTaggedCount: selection.alreadyTaggedCount,
    estimate: {
      nonSelectorCount: selection.nonSelectorCount,
      eligibleCount: selection.eligibleCandidates.length,
      alreadyTaggedCount: selection.alreadyTaggedCount,
      estimatedUsageMicros: estimate.estimatedUsageMicros,
      estimateKind: estimate.estimateKind,
      remainingUsageMicros,
      hasEnoughUsageBalance:
        remainingUsageMicros >= estimate.estimatedUsageMicros,
    },
  };
}

/**
 * Queues eligible items for each enabled rule, with one row per item and rule.
 * A relevance rule can still queue an item with all its tags when the
 * classification is missing or has a different revision.
 */
export async function enqueueAutoTaggingBackfillForContentEntities(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  contentEntityIds: string[];
}): Promise<{
  ruleCount: number;
  eligibleCount: number;
  queuedCount: number;
  updatedCount: number;
  skippedAlreadyTaggedCount: number;
}> {
  const storage = params.deps.storage.autoTagging;
  const result = {
    ruleCount: 0,
    eligibleCount: 0,
    queuedCount: 0,
    updatedCount: 0,
    skippedAlreadyTaggedCount: 0,
  };
  if (params.contentEntityIds.length === 0) {
    return result;
  }

  const rules = await runBoundaryEffect(storage.getActiveRules(params.userId));
  result.ruleCount = rules.length;
  for (const rule of rules) {
    const selection = await runBoundaryEffect(
      resolveBackfillSelection({
        storage,
        userId: params.userId,
        input: {
          rule_id: rule.id,
          target: {
            type: "content_entities",
            content_entity_ids: params.contentEntityIds,
          },
        },
        qdrant: params.deps.storage.searchQdrant,
      }),
    );
    if (!selection.rule) {
      continue;
    }
    result.eligibleCount += selection.eligibleCandidates.length;
    result.skippedAlreadyTaggedCount += selection.alreadyTaggedCount;
    const batchId = getBatchId();
    const queueResult = await storage.upsertBackfillQueueRows({
      userId: params.userId,
      ruleId: selection.rule.id,
      target: selection.target,
      batchId,
      candidates: selection.eligibleCandidates,
    });
    result.queuedCount += queueResult.queuedCount;
    result.updatedCount += queueResult.updatedCount;
    if (queueResult.queuedCount + queueResult.updatedCount > 0) {
      await runBoundaryEffect(
        startAutoTaggingBackfill({ deps: params.deps, batchId }),
      );
    }
  }

  return result;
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
