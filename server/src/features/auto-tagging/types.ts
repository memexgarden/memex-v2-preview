import type { Effect } from "effect";
import type { OpenRouterUsageMetadata } from "~/features/open-router/types";
import type {
  CreateAutoTaggingRuleInput,
  CreateAutoTaggingRuleOutput,
  ListAutoTaggingRulesOutput,
  RelevanceRubric,
  RelevanceScore,
} from "@app/common/features/auto-tagging/types";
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
  ): Promise<AutoTagClassificationResult>;
}

export type AutoTaggingBackfillRunnerTriggerInput = {
  batchSize?: number;
  claimBatchSize?: number;
  refillBatchSize?: number;
  concurrency?: number;
  staleAfterMinutes?: number;
};

export interface AutoTaggingBackfillRunnerServiceInterface {
  trigger(input?: AutoTaggingBackfillRunnerTriggerInput): Promise<void>;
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

export type ApplyAutoTaggingInput = {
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
  ): Promise<ApplyAutoTaggingResult>;
}

export interface AutoTaggingRulesLogicInterface {
  list(userId: string): Effect.Effect<ListAutoTaggingRulesOutput, unknown>;
  create(
    input: CreateAutoTaggingRuleInput,
    userId: string,
  ): Promise<CreateAutoTaggingRuleOutput>;
}
