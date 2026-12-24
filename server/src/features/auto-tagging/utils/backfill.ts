import type {
  AutoTaggingConditionExpression,
  EnqueueAutoTaggingBackfillInput,
  EnqueueAutoTaggingBackfillOutput,
  GetAutoTaggingBackfillEstimateInput,
  GetAutoTaggingBackfillEstimateOutput,
  ListAutoTaggingBackfillQueueInput,
  ListAutoTaggingBackfillQueueOutput,
} from "@app/common/features/auto-tagging/types";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { AutoTagRuleRow } from "../storage/auto-tagging-storage";
import type { AutoTaggingStorageInterface } from "../storage/types";
import {
  buildAiContext,
  estimateFullContentUsageMicros,
} from "./ai-prompt-context";
import {
  collectAiPromptTasks,
  legacyRuleToConditionExpression,
} from "./rule-conditions";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { startAutoTaggingBackfill } from "./backfill-start";
import {
  listBackfillCandidates,
  resolveBackfillTarget,
} from "./backfill-targets";
import { getAutoTagContentContext } from "./content-context";

import {
  clampPositiveInteger,
  getBatchId,
  requireUserId,
  type BackfillSelection,
  type CheapConditionEvaluation,
} from "./backfill-helpers";
import type { QdrantLexicalReader } from "../../search/types";

function evaluateCheapConditionExpression(params: {
  expression: AutoTaggingConditionExpression | null;
  contentType: string;
  tagIds: Set<string>;
}): CheapConditionEvaluation {
  const expression = params.expression;
  if (!expression) {
    return true;
  }

  if (expression.type === "contentType") {
    return params.contentType === expression.contentType;
  }
  if (expression.type === "tag") {
    return params.tagIds.has(expression.tagId);
  }
  if (expression.type === "keyword") {
    return expression.text.trim().length === 0 ? true : "unknown";
  }
  if (expression.type === "aiPrompt") {
    return expression.prompt.trim().length === 0 ? true : "unknown";
  }
  if (expression.type === "not") {
    const child = evaluateCheapConditionExpression({
      ...params,
      expression: expression.child,
    });
    return child === "unknown" ? "unknown" : !child;
  }

  const children = expression.children.map((child) =>
    evaluateCheapConditionExpression({ ...params, expression: child }),
  );
  if (expression.operator === "AND") {
    if (children.some((child) => child === false)) {
      return false;
    }
    return children.some((child) => child === "unknown") ? "unknown" : true;
  }

  if (children.some((child) => child === true)) {
    return true;
  }
  return children.some((child) => child === "unknown") ? "unknown" : false;
}

function legacyRuleAllowsContentType(
  rule: AutoTagRuleRow,
  contentType: string,
): boolean {
  return (
    rule.content_types.length === 0 ||
    rule.content_types.includes(contentType as PersistedContentEntityType)
  );
}

function ruleCanStillMatchCandidate(params: {
  rule: AutoTagRuleRow;
  candidate: { contentType: string; contentEntityId: string };
  tagIds: Set<string>;
}): boolean {
  const expression =
    params.rule.condition_expression ??
    legacyRuleToConditionExpression(params.rule);
  if (!expression) {
    return legacyRuleAllowsContentType(
      params.rule,
      params.candidate.contentType,
    );
  }

  return (
    evaluateCheapConditionExpression({
      expression,
      contentType: params.candidate.contentType,
      tagIds: params.tagIds,
    }) !== false
  );
}

async function getSelectedRule(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  ruleId?: string;
}): Promise<AutoTagRuleRow | null> {
  const ruleId = params.ruleId?.trim();
  if (!ruleId) {
    return null;
  }

  const rules = await params.storage.getEnabledRulesByIds({
    userId: params.userId,
    ruleIds: [ruleId],
  });
  const rule = rules[0];
  if (!rule) {
    throw new Error("Auto-tagging rule was not found");
  }
  return rule;
}

async function resolveBackfillSelection(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  input: GetAutoTaggingBackfillEstimateInput;
  qdrant?: QdrantLexicalReader;
}): Promise<BackfillSelection> {
  const target = await resolveBackfillTarget({
    storage: params.storage,
    userId: params.userId,
    target: params.input.target,
  });
  const [rule, candidates] = await Promise.all([
    getSelectedRule({
      storage: params.storage,
      userId: params.userId,
      ruleId: params.input.rule_id,
    }),
    listBackfillCandidates({
      storage: params.storage,
      userId: params.userId,
      requestedTarget: params.input.target,
      resolvedTarget: target,
      qdrant: params.qdrant,
    }),
  ]);

  if (!rule) {
    return {
      rule: null,
      target,
      nonSelectorCount: candidates.length,
      eligibleCandidates: candidates,
      alreadyTaggedCount: 0,
    };
  }

  const existingTagIdsByContentEntityId =
    await params.storage.getTagIdsByContentEntityIds({
      userId: params.userId,
      contentEntityIds: candidates.map(
        (candidate) => candidate.contentEntityId,
      ),
    });
  const relevanceClassificationsByContentEntityId = rule.relevance_rubric
    ? await params.storage.getRelevanceClassificationsByContentEntityIds({
        ruleId: rule.id,
        contentEntityIds: candidates.map(
          (candidate) => candidate.contentEntityId,
        ),
      })
    : new Map<string, { revision: number; relevanceScore: number | null }>();
  const matchingCandidates = candidates.filter((candidate) => {
    const existingTagIds =
      existingTagIdsByContentEntityId.get(candidate.contentEntityId) ??
      new Set<string>();
    return ruleCanStillMatchCandidate({
      rule,
      candidate,
      tagIds: existingTagIds,
    });
  });
  const eligibleCandidates = matchingCandidates.filter((candidate) => {
    if (rule.relevance_rubric && rule.classification_revision != null) {
      const classification = relevanceClassificationsByContentEntityId.get(
        candidate.contentEntityId,
      );
      if (classification?.revision !== rule.classification_revision) {
        return true;
      }
      return classification.relevanceScore == null
        ? false
        : !rule.add_tag_ids.every((tagId) =>
            existingTagIdsByContentEntityId
              .get(candidate.contentEntityId)
              ?.has(tagId),
          );
    }
    const existingTagIds =
      existingTagIdsByContentEntityId.get(candidate.contentEntityId) ??
      new Set<string>();
    return !rule.add_tag_ids.every((tagId) => existingTagIds.has(tagId));
  });

  return {
    rule,
    target,
    nonSelectorCount: candidates.length,
    eligibleCandidates,
    alreadyTaggedCount: matchingCandidates.length - eligibleCandidates.length,
  };
}

async function estimateUsageMicros(params: {
  storage: AutoTaggingStorageInterface;
  contentBodies: FunctionHandlerDeps["storage"]["contentBodies"];
  userId: string;
  rule: AutoTagRuleRow | null;
  candidates: Array<{ contentEntityId: string }>;
}): Promise<
  Pick<
    GetAutoTaggingBackfillEstimateOutput,
    "estimatedUsageMicros" | "estimateKind"
  >
> {
  if (!params.rule || params.candidates.length === 0) {
    return { estimatedUsageMicros: 0, estimateKind: "none" };
  }

  const expression =
    params.rule.condition_expression ??
    legacyRuleToConditionExpression(params.rule);
  const aiTasks = collectAiPromptTasks({
    rule: params.rule,
    expression,
  });
  if (aiTasks.length === 0) {
    return { estimatedUsageMicros: 0, estimateKind: "none" };
  }

  let estimatedUsageMicros = 0;

  for (const candidate of params.candidates) {
    const context = await getAutoTagContentContext({
      storage: params.storage,
      contentBodies: params.contentBodies,
      userId: params.userId,
      contentEntityId: candidate.contentEntityId,
    });
    if (!context) {
      continue;
    }
    const tasksWithContext = aiTasks
      .map((task) => ({
        ...task,
        context: buildAiContext({
          context,
        }),
      }))
      .filter((task) => task.context.trim().length > 0);
    estimatedUsageMicros += estimateFullContentUsageMicros(tasksWithContext);
  }

  return {
    estimatedUsageMicros,
    estimateKind: "estimated",
  };
}

export async function getAutoTaggingBackfillEstimate(
  input: GetAutoTaggingBackfillEstimateInput,
  deps: FunctionHandlerDeps,
): Promise<GetAutoTaggingBackfillEstimateOutput> {
  const userId = requireUserId(deps);
  const storage = deps.storage.autoTagging;
  const selection = await resolveBackfillSelection({
    storage,
    userId,
    input,
    qdrant: deps.storage.searchQdrant,
  });
  const [estimate, remainingUsageMicros] = await Promise.all([
    estimateUsageMicros({
      storage,
      contentBodies: deps.storage.contentBodies,
      userId,
      rule: selection.rule,
      candidates: selection.eligibleCandidates,
    }),
    deps.contentBillingWorkflow.getTotalRemainingUsageBalanceMicros(userId),
  ]);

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
  const selection = await resolveBackfillSelection({
    storage,
    userId,
    input: estimateInput,
    qdrant: deps.storage.searchQdrant,
  });
  if (!selection.rule) {
    throw new Error("Auto-tagging rule is required");
  }

  const [estimate, remainingUsageMicros] = await Promise.all([
    estimateUsageMicros({
      storage,
      contentBodies: deps.storage.contentBodies,
      userId,
      rule: selection.rule,
      candidates: selection.eligibleCandidates,
    }),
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

  const rules = await storage.getActiveRules(params.userId);
  result.ruleCount = rules.length;
  for (const rule of rules) {
    const selection = await resolveBackfillSelection({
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
    });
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

export async function listAutoTaggingBackfillQueue(
  input: ListAutoTaggingBackfillQueueInput,
  deps: FunctionHandlerDeps,
): Promise<ListAutoTaggingBackfillQueueOutput> {
  const userId = requireUserId(deps);
  const storage = deps.storage.autoTagging;
  const limit = clampPositiveInteger(input.limit, 50, 50);
  const items = await storage.listBackfillQueue({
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
}
