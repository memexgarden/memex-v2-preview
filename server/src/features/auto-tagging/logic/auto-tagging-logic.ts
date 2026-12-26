import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendStorageModules } from "../../core/types";
import type {
  AutoTagContentContext,
  AutoTagRuleRow,
} from "../storage/auto-tagging-storage";
import type { AutoTaggingStorageInterface } from "../storage/types";
import type {
  ApplyAutoTaggingInput,
  ApplyAutoTaggingResult,
  AutoTagClassificationResult,
  AutoTaggingAiEvaluation,
  AutoTaggingAiServiceInterface,
} from "../types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  attempt,
  attemptSync,
  DATABASE_RETRY,
  databaseStep,
} from "../../core/utils/attempt";
import { needsRequiredMediaEnrichment } from "../../core/utils/required-media-ready";
import {
  buildFullMatchText,
  getAutoTagContentContext,
} from "../utils/content-context";
import { buildAiContext } from "../utils/ai-prompt-context";
import {
  collectAiPromptTasks,
  evaluateConditionExpression,
  legacyRuleToConditionExpression,
  ruleAllowsContentType,
} from "../utils/rule-conditions";
import { mergeTagDecision } from "../utils/auto-tagging-helpers";
import type { AutoTagDecision } from "../utils/auto-tagging-helpers";

export type AutoTaggingLogicDeps = {
  storage: AutoTaggingStorageInterface;
  contentBodies: BackendStorageModules["contentBodies"];
  aiService?: AutoTaggingAiServiceInterface;
  getAiServiceForUser?: (userId: string) => AutoTaggingAiServiceInterface;
  billingStorage: BackendStorageModules;
};

export type ApplyAutoTaggingForUsersInput = {
  userIds: string[];
  contentEntityId: string;
  ruleIds?: string[];
};

export class AutoTaggingLogic extends Logic<
  AutoTaggingLogicDeps,
  Record<string, never>
> {
  constructor(deps: AutoTaggingLogicDeps) {
    super({ deps, initialState: {} });
  }

  applyAutoTagging(
    input: ApplyAutoTaggingInput,
  ): Effect.Effect<ApplyAutoTaggingResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = input.userId?.trim();
      if (!userId) {
        return { appliedTagIds: [], aiEvaluations: [] };
      }

      const [rules, context] = yield* Effect.all(
        [
          input.ruleIds
            ? this.deps.storage.getEnabledRulesByIds({
                userId,
                ruleIds: input.ruleIds,
              })
            : this.deps.storage.getActiveRules(userId),
          getAutoTagContentContext({
            storage: this.deps.storage,
            contentBodies: this.deps.contentBodies,
            userId,
            contentEntityId: input.contentEntityId,
          }),
        ],
        { concurrency: "unbounded" },
      );

      if (rules.length === 0) {
        return { appliedTagIds: [], aiEvaluations: [] };
      }
      if (!context) {
        return yield* Effect.fail(
          new Error("Auto-tagging content could not be loaded"),
        );
      }

      return yield* this.applyRulesForUser({
        userId,
        contentEntityId: input.contentEntityId,
        context,
        rules,
        classifyBackfill: input.classifyBackfill,
      });
    });
  }

  applyAutoTaggingForUsers(input: ApplyAutoTaggingForUsersInput): Effect.Effect<
    {
      appliedTagIdsByUserId: Record<string, string[]>;
      skippedAiReasonsByUserId: Record<string, string>;
    },
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const userIds = [
        ...new Set(
          input.userIds
            .map((userId) => userId.trim())
            .filter((userId) => userId.length > 0),
        ),
      ];
      if (userIds.length === 0) {
        return { appliedTagIdsByUserId: {}, skippedAiReasonsByUserId: {} };
      }

      const rulesByUserIdEntries = yield* Effect.forEach(
        userIds,
        (userId) =>
          Effect.map(
            input.ruleIds
              ? this.deps.storage.getEnabledRulesByIds({
                  userId,
                  ruleIds: input.ruleIds,
                })
              : this.deps.storage.getActiveRules(userId),
            (rules) => [userId, rules] as const,
          ),
        { concurrency: "unbounded" },
      );

      const appliedTagIdsByUserId: Record<string, string[]> = {};
      const skippedAiReasonsByUserId: Record<string, string> = {};
      for (const [userId, rules] of rulesByUserIdEntries) {
        const context = yield* getAutoTagContentContext({
          storage: this.deps.storage,
          contentBodies: this.deps.contentBodies,
          userId,
          contentEntityId: input.contentEntityId,
        });
        if (!context) continue;
        const result = yield* this.applyRulesForUser({
          userId,
          contentEntityId: input.contentEntityId,
          context,
          rules,
        });
        if (result.appliedTagIds.length > 0) {
          appliedTagIdsByUserId[userId] = result.appliedTagIds;
        }
        if (result.skippedAiReason) {
          skippedAiReasonsByUserId[userId] = result.skippedAiReason;
        }
      }

      return { appliedTagIdsByUserId, skippedAiReasonsByUserId };
    });
  }

  /** Only the AI call can be cut: its answer is paid, so its tags are stored. */
  private applyRulesForUser(params: {
    userId: string;
    contentEntityId: string;
    context: AutoTagContentContext;
    rules: AutoTagRuleRow[];
    classifyBackfill?: ApplyAutoTaggingInput["classifyBackfill"];
  }): Effect.Effect<ApplyAutoTaggingResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (params.context.contentType === "selector") {
        return { appliedTagIds: [], aiEvaluations: [] };
      }

      if (params.rules.length === 0) {
        return { appliedTagIds: [], aiEvaluations: [] };
      }
      if (
        needsRequiredMediaEnrichment({
          ...params.context.metadata,
          type: params.context.contentType,
        } as Partial<ContentEntity>)
      ) {
        return yield* Effect.fail(
          new Error("Auto-tagging requires completed media enrichment"),
        );
      }

      const eligibleRules = params.rules.filter((rule) =>
        rule.condition_expression
          ? true
          : ruleAllowsContentType(rule, params.context.contentType),
      );
      if (eligibleRules.length === 0) {
        return { appliedTagIds: [], aiEvaluations: [] };
      }

      const fullMatchText = buildFullMatchText(params.context);
      const tagIds = new Set(
        yield* attempt(() =>
          this.deps.storage.getContentTagIds({
            userId: params.userId,
            contentEntityId: params.contentEntityId,
          }),
        ),
      );
      const rulesWithExpressions = eligibleRules.map((rule) => ({
        rule,
        expression:
          rule.condition_expression ?? legacyRuleToConditionExpression(rule),
      }));
      const preAiMatchedRules: AutoTagRuleRow[] = [];
      const aiRules: AutoTagRuleRow[] = [];
      for (const { rule, expression } of rulesWithExpressions) {
        const evaluation = evaluateConditionExpression({
          expression,
          context: params.context,
          fullMatchText,
          tagIds,
          ruleId: rule.id,
        });
        if (evaluation === true) {
          preAiMatchedRules.push(rule);
        } else if (evaluation === "needs-ai") {
          aiRules.push(rule);
        }
      }

      const aiTasks = aiRules.flatMap((rule) =>
        collectAiPromptTasks({
          rule,
          expression:
            rule.condition_expression ?? legacyRuleToConditionExpression(rule),
        }),
      );
      let aiMatchedTaskIds = new Set<string>();
      const aiDecisionByTaskId = new Map<string, AutoTagDecision>();
      let aiEvaluations: AutoTaggingAiEvaluation[] = [];

      if (aiTasks.length > 0) {
        const contentContext = buildAiContext({ context: params.context });
        if (!contentContext.trim()) {
          return yield* Effect.fail(
            new Error(
              "Auto-tagging requires source text or completed media enrichment",
            ),
          );
        }
        const runnableTasks = aiTasks.map((task) => ({
          ...task,
          context: contentContext,
        }));
        const aiService = yield* attemptSync(
          () =>
            this.deps.getAiServiceForUser?.(params.userId) ??
            this.deps.aiService,
        );
        if (!aiService) {
          return yield* Effect.fail(
            new Error("Auto-tagging AI service is not configured"),
          );
        }
        const input = {
          tags: runnableTasks.map((task) => ({
            taskId: task.taskId,
            ruleId: task.ruleId,
            tagName: task.tagName,
            prompt: task.prompt,
            ...(task.relevanceRubric
              ? {
                  relevanceRubric: task.relevanceRubric,
                }
              : {}),
            contentContext: task.context,
          })),
        };
        const classify = Effect.interruptible(
          Effect.suspend(() => aiService.classifyTags(input)),
        );
        const aiResults = yield* params.classifyBackfill
          ? params.classifyBackfill({
              input,
              rules: aiRules,
              classify,
            })
          : classify;
        const evaluatedTaskIds = new Set(
          aiResults.map((result) => result.taskId),
        );
        if (
          aiResults.length !== runnableTasks.length ||
          runnableTasks.some((task) => !evaluatedTaskIds.has(task.taskId))
        ) {
          return yield* Effect.fail(
            new Error("Auto-tagging did not evaluate every applicable AI rule"),
          );
        }

        const billableAiResults: AutoTagClassificationResult = aiResults;
        const rulesById = new Map(aiRules.map((rule) => [rule.id, rule]));
        yield* databaseStep(() =>
          this.deps.storage.removeTagsFromContentEntity({
            userId: params.userId,
            contentEntityId: params.contentEntityId,
            tagIds: billableAiResults.flatMap((result) => {
              const rule = rulesById.get(result.ruleId);
              return rule?.relevance_rubric && !result.shouldApply
                ? rule.add_tag_ids
                : [];
            }),
          }),
        );
        yield* databaseStep(() =>
          this.deps.storage.upsertRelevanceClassifications({
            userId: params.userId,
            contentEntityId: params.contentEntityId,
            classifications: billableAiResults.flatMap((result) => {
              const rule = rulesById.get(result.ruleId);
              if (
                !rule?.relevance_rubric ||
                rule.classification_revision == null ||
                !rule.relevance_view_id ||
                !rule.relevance_ai_filter_id
              ) {
                return [];
              }
              return [
                {
                  ruleId: rule.id,
                  viewId: rule.relevance_view_id,
                  aiFilterId: rule.relevance_ai_filter_id,
                  revision: rule.classification_revision,
                  relevanceScore: result.relevanceScore ?? null,
                  explanation: result.reason,
                },
              ];
            }),
          }),
        );
        aiEvaluations = billableAiResults
          .filter(
            (
              result,
            ): result is AutoTagClassificationResult[number] & {
              taskId: string;
            } => typeof result.taskId === "string",
          )
          .map((result) => ({
            taskId: result.taskId,
            ruleId: result.ruleId,
            shouldApply: result.shouldApply,
            confidence: result.confidence,
            reason: result.reason,
          }));

        aiMatchedTaskIds = new Set(
          billableAiResults
            .filter(
              (
                result,
              ): result is AutoTagClassificationResult[number] & {
                taskId: string;
              } => result.shouldApply && typeof result.taskId === "string",
            )
            .map((result) => result.taskId),
        );
        for (const result of billableAiResults) {
          if (result.shouldApply && typeof result.taskId === "string") {
            aiDecisionByTaskId.set(result.taskId, {
              confidence: result.confidence,
              reason: result.reason,
            });
          }
        }
      }

      const postAiMatchedRules = aiRules.filter((rule) => {
        const expression =
          rule.condition_expression ?? legacyRuleToConditionExpression(rule);
        return (
          evaluateConditionExpression({
            expression,
            context: params.context,
            fullMatchText,
            tagIds,
            aiMatchedTaskIds,
            ruleId: rule.id,
          }) === true
        );
      });
      const tagDecisionById = new Map<string, AutoTagDecision>();
      for (const rule of postAiMatchedRules) {
        const decision = collectAiPromptTasks({
          rule,
          expression:
            rule.condition_expression ?? legacyRuleToConditionExpression(rule),
        }).reduce<AutoTagDecision | undefined>((highestDecision, task) => {
          const taskDecision = aiDecisionByTaskId.get(task.taskId);
          if (taskDecision == null) {
            return highestDecision;
          }
          if (
            highestDecision == null ||
            taskDecision.confidence > highestDecision.confidence
          ) {
            return taskDecision;
          }
          return highestDecision;
        }, undefined);

        mergeTagDecision({
          tagDecisionById,
          tagIds: rule.add_tag_ids,
          decision,
        });
      }
      const appliedTagIds = [
        ...new Set(
          [...preAiMatchedRules, ...postAiMatchedRules].flatMap(
            (rule) => rule.add_tag_ids,
          ),
        ),
      ];
      yield* this.deps.storage
        .addTagsToContentEntity({
          userId: params.userId,
          contentEntityId: params.contentEntityId,
          tagIds: appliedTagIds,
          tagConfidences: Object.fromEntries(
            [...tagDecisionById].map(([tagId, decision]) => [
              tagId,
              decision.confidence,
            ]),
          ),
          tagReasons: Object.fromEntries(
            [...tagDecisionById].map(([tagId, decision]) => [
              tagId,
              decision.reason,
            ]),
          ),
          tagClassificationRevisions: Object.fromEntries(
            postAiMatchedRules.flatMap((rule) =>
              rule.classification_revision == null
                ? []
                : rule.add_tag_ids.map((tagId) => [
                    tagId,
                    rule.classification_revision!,
                  ]),
            ),
          ),
        })
        .pipe(Effect.retry(DATABASE_RETRY), Effect.uninterruptible);

      return {
        appliedTagIds,
        aiEvaluations,
      };
    }).pipe(Effect.uninterruptible);
  }
}
