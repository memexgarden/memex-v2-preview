import type {
  AutoTaggingConditionExpression,
  RelevanceRubric,
  AutoTaggingBackfillTarget,
  AutoTaggingBackfillQueueItem,
} from "@app/common/features/auto-tagging/types";
import type { PersistedContentEntityType } from "@app/common/features/page-interactions/content-entity-types";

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

export type AutoTaggingBackfillClaim = {
  requestId: string;
  userId: string;
  contentEntityId: string;
  contentType: string | null;
  ruleId: string;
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
  getActiveRules(userId: string): Promise<AutoTagRuleRow[]>;
  getEnabledRulesByIds(params: {
    userId: string;
    ruleIds: string[];
  }): Promise<AutoTagRuleRow[]>;
  getTagIdsByUserLibraryIds(
    userLibraryIds: string[],
  ): Promise<Map<string, Set<string>>>;
  getTagIdsByContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<Map<string, Set<string>>>;
  getTagClassificationRevisionsByContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
    tagIds: string[];
  }): Promise<Map<string, Map<string, number | null>>>;
  getRelevanceClassificationsByContentEntityIds(params: {
    ruleId: string;
    contentEntityIds: string[];
  }): Promise<Map<string, { revision: number; relevanceScore: number | null }>>;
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
  }): Promise<AutoTaggingBackfillQueueUpsertResult>;
  listBackfillQueue(params: {
    userId: string;
    limit: number;
    offset: number;
    includeCompleted: boolean;
  }): Promise<AutoTaggingBackfillQueueItem[]>;
  claimBackfillRequests(params: {
    limit: number;
    staleAfterMinutes: number;
  }): Promise<AutoTaggingBackfillClaim[]>;
  listSavedBackfillRows(params: {
    userId: string;
    contentEntityIds?: string[];
  }): Promise<AutoTaggingBackfillRow[]>;
  /** The subset of ids the user may read. Owning a rule grants no content. */
  listReadableContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<string[]>;
  listContentEntityBackfillRows(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<AutoTaggingBackfillRow[]>;
  listBackfillFolderRows(folderIds: string[]): Promise<AutoTaggingFolderRow[]>;
  listTagTargetContentEntityIds(params: {
    userId: string;
    tagIds: string[];
  }): Promise<string[]>;
  getBackfillView(viewId: string): Promise<AutoTaggingViewRow | null>;
  getSharedViewResourceId(viewId: string): Promise<string | null>;
  hasActiveSharedViewGrant(params: {
    userId: string;
    sharedResourceId: string;
  }): Promise<boolean>;
  listViewExpressionContentEntityIds(params: {
    expression: unknown;
    viewOwnerId: string;
    tagUserIds: string[];
    universeContentEntityIds: string[];
  }): Promise<string[]>;
  listUserLibraryContentEntityIds(userId: string): Promise<string[]>;
  listFailedAutoTaggingRows(params: {
    userId: string;
    failedSince?: string;
  }): Promise<AutoTaggingFailedStageRow[]>;
  /** Reads the user's auto-tagging outcomes in ID batches, subject to the PostgREST row limit per query. */
  listAutoTaggingOutcomeRows(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<AutoTaggingOutcomeRow[]>;
  /**
   * Connected AI runtime accounts, without credentials. `connectedSince`
   * keeps only accounts validated (or reconnected) at or after that time.
   */
  listConnectedAiRuntimeConnections(params: {
    userId?: string;
    connectedSince?: string;
  }): Promise<AutoTaggingConnectedAccountRow[]>;
  getContentTagIds(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<string[]>;
  getContentEntityRow(
    contentEntityId: string,
  ): Promise<AutoTaggingContentEntityRow | null>;
  listContentEntityRows(
    contentEntityIds: string[],
  ): Promise<AutoTaggingContentEntityRow[]>;
  listIndexedChunkRows(
    contentEntityIds: string[],
  ): Promise<AutoTaggingContentChunkRow[]>;
  listAnnotationReferenceTargetIds(contentEntityId: string): Promise<string[]>;
  listSelectorIds(contentEntityIds: string[]): Promise<string[]>;
  listRelationshipTargetIds(sourceIds: string[]): Promise<string[]>;
  listPdfPageTexts(contentEntityId: string): Promise<string[]>;
  getSavedUserIdsForContentEntity(contentEntityId: string): Promise<string[]>;
  addTagsToContentEntity(params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
    tagConfidences?: Record<string, number>;
    tagReasons?: Record<string, string>;
    tagClassificationRevisions?: Record<string, number>;
  }): Promise<void>;
}
