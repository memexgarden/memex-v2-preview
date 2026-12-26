import type { Effect } from "effect";
import type { OpenRouterUsageMetadata } from "~/features/open-router/types";
import type {
  CreateAutoTaggingRuleInput,
  CreateAutoTaggingRuleOutput,
  ListAutoTaggingRulesOutput,
  RelevanceRubric,
  RelevanceScore,
} from "@app/common/features/auto-tagging/types";
import type {
  AutoTagRuleRow,
  AutoTaggingBackfillQueueUpsertResult,
  AutoTaggingStorageInterface,
} from "./storage/types";
import type { AutoTagConfidenceBand } from "./utils/confidence-band";

export type AutoTagClassificationInput = {
  contentContext?: string;
  tags: Array<{
    taskId?: string;
    ruleId: string;
    tagName: string;
    prompt: string;
    relevanceRubric?: RelevanceRubric;
    contentContext?: string;
  }>;
};

export type AutoTagClassificationResult = Array<{
  taskId?: string;
  ruleId: string;
  shouldApply: boolean;
  confidence: -1 | AutoTagConfidenceBand | RelevanceScore;
  relevanceScore?: RelevanceScore;
  reason: string;
  usage?: OpenRouterUsageMetadata;
}>;

export interface AutoTaggingAiServiceInterface {
  classifyTags(
    input: AutoTagClassificationInput,
  ): Effect.Effect<AutoTagClassificationResult, unknown>;
}

export type AutoTaggingBackfillRunnerTriggerInput = { batchId: string };

export interface AutoTaggingBackfillRunnerServiceInterface {
  trigger(
    input: AutoTaggingBackfillRunnerTriggerInput,
  ): Effect.Effect<void, unknown>;
}

export type AutoTagContentInput = {
  content_entity_id?: string;
  entity_id?: string;
  content_type?: string;
  user_id?: string;
  processing_request_id?: string;
  scope?: "user";
};

export type AutoTagContentOutput = {
  success: boolean;
  appliedTagIds?: string[];
  skippedAiReason?: string;
  skippedReason?: string;
  errorMessage?: string;
  message?: string;
};

export type BackfillClassificationInput = {
  input: AutoTagClassificationInput;
  rules: AutoTagRuleRow[];
  classify: Effect.Effect<AutoTagClassificationResult, unknown>;
};

export type ApplyAutoTaggingInput = {
  classifyBackfill?: (
    params: BackfillClassificationInput,
  ) => Effect.Effect<AutoTagClassificationResult, unknown>;
  userId: string | null | undefined;
  contentEntityId: string;
  ruleIds?: string[];
};

export type AutoTaggingAiEvaluation = {
  taskId: string;
  ruleId: string;
  shouldApply: boolean;
  confidence: AutoTagClassificationResult[number]["confidence"];
  reason: string;
};

export type ApplyAutoTaggingResult = {
  appliedTagIds: string[];
  skippedAiReason?: string;
  aiEvaluations: AutoTaggingAiEvaluation[];
};

export interface AutoTaggingLogicInterface {
  applyAutoTagging(
    input: ApplyAutoTaggingInput,
  ): Effect.Effect<ApplyAutoTaggingResult, unknown>;
}

export type AutoTaggingBackfillQueueRows = Parameters<
  AutoTaggingStorageInterface["upsertBackfillQueueRows"]
>[0];

export interface AutoTaggingBackfillQueueLogicInterface {
  queueRows(
    rows: AutoTaggingBackfillQueueRows,
  ): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown>;
  /** Queues only the pages of `itemIds` that failed before a worker took them. */
  queueUnstartedRows(
    rows: AutoTaggingBackfillQueueRows & { itemIds: string[] },
  ): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown>;
}

export interface AutoTaggingRulesLogicInterface {
  list(userId: string): Effect.Effect<ListAutoTaggingRulesOutput, unknown>;
  create(
    input: CreateAutoTaggingRuleInput,
    userId: string,
  ): Promise<CreateAutoTaggingRuleOutput>;
}
