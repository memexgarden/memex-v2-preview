import type { Effect } from "effect";
import type {
  AutoTaggingConditionExpression,
  RelevanceRubric,
  AutoTaggingBackfillTarget,
  AutoTaggingBackfillQueueItem,
} from "@app/common/features/auto-tagging/types";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";

export type AutoTagRuleRow = {
  id: string;
  user_id: string;
  tag_id: string;
  tag_name: string;
  add_tag_ids: string[];
  add_tag_names: string[];
  text_queries: string[];
  ai_prompt: string | null;
  content_types: PersistedContentEntityType[];
  condition_expression: AutoTaggingConditionExpression | null;
  relevance_rubric: RelevanceRubric | null;
  classification_revision: number | null;
  relevance_view_id: string | null;
  relevance_ai_filter_id: string | null;
};

export type AutoTagContentContext = {
  contentEntityId: string;
  contentType: string;
  metadata: Record<string, unknown>;
  summaryTexts: string[];
  chunkTexts: string[];
};

export type AutoTaggingBackfillCandidate = {
  userLibraryId: string;
  contentEntityId: string;
  contentType: string;
  contentTitle: string;
};

/** Persisted rows used by Logic to build the backfill candidate set. */
export type AutoTaggingBackfillRow = {
  userLibraryId: string | null;
  contentEntityId: string;
  contentType: string;
  contentTitle: string;
};

export type AutoTaggingFailedStageRow = {
  contentEntityId: string;
  error: string | null;
  /** `result_payload.aiConnectionUnavailable.auto_tagging` is recorded. */
  connectionUnavailable: boolean;
  finishedAt: string;
};

export type AutoTaggingOutcomeRow = AutoTaggingFailedStageRow & {
  source: string;
  overallStatus: string;
  autoTaggingStatus: string;
};

export type AutoTaggingUnstartedItem = {
  id: string;
  contentEntityId: string;
  ruleId: string;
};

export type AutoTaggingRunRow = {
  id: string;
  contentEntityId: string;
  /** Only a backfill names its rule. A save runs every rule. */
  ruleId: string | null;
  source: string;
  overallStatus: string;
  autoTaggingStatus: string;
  attempts: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AutoTaggingConnectedAccountRow = {
  userId: string;
  /** When the account was last validated or reconnected. */
  connectedAt: string;
};

export type AutoTaggingBackfillQueueUpsertResult = {
  queuedCount: number;
  updatedCount: number;
};

export type AutoTaggingFolderRow = {
  id: string;
  userId: string | null;
  members: unknown[];
};

export type AutoTaggingViewRow = {
  id: string;
  userId: string;
  expression: unknown;
};

export type AutoTaggingContentEntityRow = {
  id: string;
  type: string;
  metadata: Record<string, unknown>;
};

export type AutoTaggingContentChunkRow = {
  contentEntityId: string;
  text: string;
};

export interface AutoTaggingStorageInterface {
  getContentType(contentEntityId: string): Promise<string | null>;
  getActiveRules(userId: string): Effect.Effect<AutoTagRuleRow[], unknown>;
  getEnabledRulesByIds(params: {
    userId: string;
    ruleIds: string[];
  }): Effect.Effect<AutoTagRuleRow[], unknown>;
  getTagIdsByContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Effect.Effect<Map<string, Set<string>>, unknown>;
  getRelevanceClassificationsByContentEntityIds(params: {
    ruleId: string;
    contentEntityIds: string[];
  }): Effect.Effect<
    Map<string, { revision: number; relevanceScore: number | null }>,
    unknown
  >;
  upsertRelevanceClassifications(params: {
    userId: string;
    contentEntityId: string;
    classifications: Array<{
      ruleId: string;
      viewId: string;
      aiFilterId: string;
      revision: number;
      relevanceScore: 1 | 2 | 3 | 4 | 5 | null;
      explanation: string;
    }>;
  }): Promise<void>;
  removeTagsFromContentEntity(params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
  }): Promise<void>;
  upsertBackfillQueueRows(params: {
    userId: string;
    ruleId: string;
    target: AutoTaggingBackfillTarget;
    batchId: string;
    candidates: AutoTaggingBackfillCandidate[];
  }): Effect.Effect<AutoTaggingBackfillQueueUpsertResult, unknown>;
  listBackfillQueue(params: {
    userId: string;
    limit: number;
    offset: number;
    includeCompleted: boolean;
  }): Effect.Effect<AutoTaggingBackfillQueueItem[], unknown>;
  listUnfinishedBackfills(params: {
    updatedSince: string;
  }): Effect.Effect<string[], unknown>;
  listUnfinishedBackfillRequestIds(params: {
    batchId: string;
  }): Effect.Effect<string[], unknown>;
  failQueuedBackfillRows(params: {
    batchId: string;
    message: string;
  }): Effect.Effect<void, unknown>;
  listSavedBackfillRows(params: {
    userId: string;
    contentEntityIds?: string[];
  }): Effect.Effect<AutoTaggingBackfillRow[], unknown>;
  /** The subset of ids the user may read. Owning a rule grants no content. */
  listReadableContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Effect.Effect<string[], unknown>;
  listContentEntityBackfillRows(params: {
    userId: string;
    contentEntityIds: string[];
  }): Effect.Effect<AutoTaggingBackfillRow[], unknown>;
  listBackfillFolderRows(
    folderIds: string[],
  ): Effect.Effect<AutoTaggingFolderRow[], unknown>;
  listTagTargetContentEntityIds(params: {
    userId: string;
    tagIds: string[];
  }): Effect.Effect<string[], unknown>;
  getBackfillView(
    viewId: string,
  ): Effect.Effect<AutoTaggingViewRow | null, unknown>;
  getSharedViewResourceId(
    viewId: string,
  ): Effect.Effect<string | null, unknown>;
  hasActiveSharedViewGrant(params: {
    userId: string;
    sharedResourceId: string;
  }): Effect.Effect<boolean, unknown>;
  listViewExpressionContentEntityIds(params: {
    expression: unknown;
    viewOwnerId: string;
    tagUserIds: string[];
    universeContentEntityIds: string[];
  }): Effect.Effect<string[], unknown>;
  listUserLibraryContentEntityIds(
    userId: string,
  ): Effect.Effect<string[], unknown>;
  listFailedAutoTaggingRows(params: {
    userId: string;
  }): Effect.Effect<AutoTaggingFailedStageRow[], unknown>;
  /** Failed backfill items that show no attempt. */
  listUnstartedBackfillItems(params: {
    userId: string;
  }): Effect.Effect<AutoTaggingUnstartedItem[], unknown>;
  /** Every save and backfill row of the pages. */
  listAutoTaggingRuns(params: {
    userId: string;
    contentEntityIds: string[];
  }): Effect.Effect<AutoTaggingRunRow[], unknown>;
  /** Reads the user's auto-tagging outcomes in ID batches, subject to the PostgREST row limit per query. */
  listAutoTaggingOutcomeRows(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<AutoTaggingOutcomeRow[]>;
  /** Connected AI runtime accounts, without credentials. */
  listConnectedAiRuntimeConnections(params: {
    userId?: string;
  }): Effect.Effect<AutoTaggingConnectedAccountRow[], unknown>;
  getContentTagIds(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<string[]>;
  getContentEntityRow(
    contentEntityId: string,
  ): Effect.Effect<AutoTaggingContentEntityRow | null, unknown>;
  listContentEntityRows(
    contentEntityIds: string[],
  ): Effect.Effect<AutoTaggingContentEntityRow[], unknown>;
  listIndexedChunkRows(
    contentEntityIds: string[],
  ): Effect.Effect<AutoTaggingContentChunkRow[], unknown>;
  listAnnotationReferenceTargetIds(
    contentEntityId: string,
  ): Effect.Effect<string[], unknown>;
  listSelectorIds(contentEntityIds: string[]): Effect.Effect<string[], unknown>;
  listRelationshipTargetIds(
    sourceIds: string[],
  ): Effect.Effect<string[], unknown>;
  listPdfPageTexts(contentEntityId: string): Effect.Effect<string[], unknown>;
  addTagsToContentEntity(params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
    tagConfidences?: Record<string, number>;
    tagReasons?: Record<string, string>;
    tagClassificationRevisions?: Record<string, number>;
  }): Effect.Effect<void, unknown>;
}
