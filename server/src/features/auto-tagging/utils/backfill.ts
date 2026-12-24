import { Effect } from "effect";
import type {
  EnqueueAutoTaggingBackfillInput,
  EnqueueAutoTaggingBackfillOutput,
  GetAutoTaggingBackfillEstimateInput,
  GetAutoTaggingBackfillEstimateOutput,
  ListAutoTaggingBackfillQueueInput,
  ListAutoTaggingBackfillQueueOutput,
  SweepAutoTaggingBackfillInput,
  SweepAutoTaggingBackfillOutput,
} from "@app/common/features/auto-tagging/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";
import type { AutoTaggingStorageInterface } from "../storage/types";
import {
  clampPositiveInteger,
  getBatchId,
  requireUserId,
  type BackfillClaim,
  type BackfillDrainConfig,
} from "./backfill-helpers";
import {
  estimateUsageMicros,
  resolveBackfillSelection,
} from "./backfill-selection";
import { runAutoTaggingForContentEntity } from "./run-auto-tagging";

async function triggerBackfillRunnerBestEffort(params: {
  deps: FunctionHandlerDeps;
  requestedCount: number;
}): Promise<void> {
  if (params.requestedCount <= 0) {
    return;
  }

  try {
    await params.deps.services.autoTaggingBackfillRunner.trigger({
      claimBatchSize: Math.min(Math.max(params.requestedCount, 100), 200),
      refillBatchSize: Math.min(params.requestedCount, 100),
    });
  } catch (error) {
    console.warn(
      "Failed to trigger auto-tagging backfill worker; queued rows will be picked up by the periodic sweeper:",
      error,
    );
  }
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
  await triggerBackfillRunnerBestEffort({
    deps,
    requestedCount: queueResult.queuedCount + queueResult.updatedCount,
  });

  return {
    success: true,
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
  dryRun?: boolean;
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
  const batchId = getBatchId();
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
    if (params.dryRun) {
      continue;
    }
    const queueResult = await storage.upsertBackfillQueueRows({
      userId: params.userId,
      ruleId: selection.rule.id,
      target: selection.target,
      batchId,
      candidates: selection.eligibleCandidates,
    });
    result.queuedCount += queueResult.queuedCount;
    result.updatedCount += queueResult.updatedCount;
  }

  await triggerBackfillRunnerBestEffort({
    deps: params.deps,
    requestedCount: result.queuedCount + result.updatedCount,
  });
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

function getBackfillDrainConfig(
  input: SweepAutoTaggingBackfillInput,
): BackfillDrainConfig {
  const concurrency = clampPositiveInteger(input.concurrency, 100, 100);
  const initialClaimBatchSize = clampPositiveInteger(
    input.claimBatchSize ?? input.batchSize,
    200,
    500,
  );

  return {
    initialClaimBatchSize,
    refillBatchSize: clampPositiveInteger(
      input.refillBatchSize,
      concurrency,
      500,
    ),
    concurrency,
    staleAfterMinutes: clampPositiveInteger(
      input.staleAfterMinutes,
      20,
      24 * 60,
    ),
  };
}

async function runBackfillClaim(params: {
  claim: BackfillClaim;
  deps: FunctionHandlerDeps;
}): Promise<boolean> {
  const taggingResult = await runAutoTaggingForContentEntity({
    deps: params.deps,
    userId: params.claim.userId,
    contentEntityId: params.claim.contentEntityId,
    contentType: params.claim.contentType,
    processingRequestId: params.claim.requestId,
    ruleIds: [params.claim.ruleId],
    stageAlreadyRunning: true,
  });
  return !taggingResult.errorMessage;
}

async function drainBackfillQueue(params: {
  storage: AutoTaggingStorageInterface;
  deps: FunctionHandlerDeps;
  config: BackfillDrainConfig;
}): Promise<{ claimed: number; completed: number; failed: number }> {
  const pendingClaims: BackfillClaim[] = [];
  const activeClaims = new Map<string, Promise<void>>();
  const errors: unknown[] = [];
  let queueExhausted = false;
  let hasClaimedInitialBatch = false;
  let claimed = 0;
  let completed = 0;
  let failed = 0;

  async function claimMore(): Promise<void> {
    const claims = await params.storage.claimBackfillRequests({
      limit: hasClaimedInitialBatch
        ? params.config.refillBatchSize
        : params.config.initialClaimBatchSize,
      staleAfterMinutes: params.config.staleAfterMinutes,
    });
    hasClaimedInitialBatch = true;

    if (claims.length === 0) {
      queueExhausted = true;
      return;
    }

    claimed += claims.length;
    queueExhausted = false;
    for (const claim of claims) {
      if (activeClaims.has(claim.requestId)) {
        continue;
      }
      pendingClaims.push(claim);
    }
  }

  function startClaim(claim: BackfillClaim): void {
    const runPromise = (async () => {
      const succeeded = await runBackfillClaim({
        claim,
        deps: params.deps,
      });
      if (succeeded) {
        completed += 1;
      } else {
        failed += 1;
      }
    })()
      .catch((error: unknown) => {
        errors.push(error);
      })
      .finally(() => {
        activeClaims.delete(claim.requestId);
      });

    activeClaims.set(claim.requestId, runPromise);
  }

  while (true) {
    if (pendingClaims.length === 0 && !queueExhausted && errors.length === 0) {
      try {
        await claimMore();
      } catch (error) {
        errors.push(error);
      }
    }

    while (
      activeClaims.size < params.config.concurrency &&
      pendingClaims.length > 0
    ) {
      const claim = pendingClaims.shift();
      if (claim) {
        startClaim(claim);
      }
    }

    if (activeClaims.size === 0) {
      if (queueExhausted || errors.length > 0) {
        break;
      }
      continue;
    }

    await Promise.race(activeClaims.values());
  }

  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(errors, "Auto-tagging backfill sweep failed");
  }

  return {
    claimed,
    completed,
    failed,
  };
}

export async function sweepAutoTaggingBackfill(
  input: SweepAutoTaggingBackfillInput,
  deps: FunctionHandlerDeps,
): Promise<SweepAutoTaggingBackfillOutput> {
  const storage = deps.storage.autoTagging;
  const result = await drainBackfillQueue({
    storage,
    deps,
    config: getBackfillDrainConfig(input),
  });

  return {
    success: true,
    claimed: result.claimed,
    completed: result.completed,
    failed: result.failed,
  };
}
