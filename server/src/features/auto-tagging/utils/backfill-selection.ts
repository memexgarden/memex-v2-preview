import { Effect } from "effect";
import type {
  AutoTaggingConditionExpression,
  GetAutoTaggingBackfillEstimateInput,
  GetAutoTaggingBackfillEstimateOutput,
} from "@app/common/features/auto-tagging/types";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { QdrantLexicalReader } from "../../search/types";
import type { AutoTagRuleRow } from "../storage/auto-tagging-storage";
import type { AutoTaggingStorageInterface } from "../storage/types";
import {
  buildAiContext,
  estimateFullContentUsageMicros,
} from "./ai-prompt-context";
import type {
  BackfillSelection,
  CheapConditionEvaluation,
} from "./backfill-helpers";
import {
  listBackfillCandidates,
  resolveBackfillTarget,
} from "./backfill-targets";
import { getAutoTagContentContext } from "./content-context";
import {
  collectAiPromptTasks,
  legacyRuleToConditionExpression,
} from "./rule-conditions";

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

function getSelectedRule(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  ruleId?: string;
}): Effect.Effect<AutoTagRuleRow | null, unknown> {
  return Effect.gen(function* () {
    const ruleId = params.ruleId?.trim();
    if (!ruleId) {
      return null;
    }

    const rules = yield* params.storage.getEnabledRulesByIds({
      userId: params.userId,
      ruleIds: [ruleId],
    });
    const rule = rules[0];
    if (!rule) {
      return yield* Effect.fail(new Error("Auto-tagging rule was not found"));
    }
    return rule;
  });
}

export function resolveBackfillSelection(params: {
  storage: AutoTaggingStorageInterface;
  userId: string;
  input: GetAutoTaggingBackfillEstimateInput;
  qdrant?: QdrantLexicalReader;
}): Effect.Effect<BackfillSelection, unknown> {
  return Effect.gen(function* () {
    const target = yield* resolveBackfillTarget({
      storage: params.storage,
      userId: params.userId,
      target: params.input.target,
    });
    const [rule, candidates] = yield* Effect.all(
      [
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
      ],
      { concurrency: "unbounded" },
    );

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
      yield* params.storage.getTagIdsByContentEntityIds({
        userId: params.userId,
        contentEntityIds: candidates.map(
          (candidate) => candidate.contentEntityId,
        ),
      });
    const relevanceClassificationsByContentEntityId = rule.relevance_rubric
      ? yield* params.storage.getRelevanceClassificationsByContentEntityIds({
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
  });
}

export function estimateUsageMicros(params: {
  storage: AutoTaggingStorageInterface;
  contentBodies: FunctionHandlerDeps["storage"]["contentBodies"];
  userId: string;
  rule: AutoTagRuleRow | null;
  candidates: Array<{ contentEntityId: string }>;
}): Effect.Effect<
  Pick<
    GetAutoTaggingBackfillEstimateOutput,
    "estimatedUsageMicros" | "estimateKind"
  >,
  unknown
> {
  return Effect.gen(function* () {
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
      const context = yield* getAutoTagContentContext({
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
  });
}
