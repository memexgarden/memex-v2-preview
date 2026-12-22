import type { BackendDatabaseClient } from "../../core/database/database";
import type {
  AutoTaggingBackfillQueueItem,
  AutoTaggingBackfillTarget,
} from "@app/common/features/auto-tagging/types";
import type {
  AutoTagRuleRow,
  AutoTaggingBackfillCandidate,
  AutoTaggingBackfillRow,
  AutoTaggingBackfillClaim,
  AutoTaggingFailedStageRow,
  AutoTaggingOutcomeRow,
  AutoTaggingConnectedAccountRow,
  AutoTaggingBackfillQueueUpsertResult,
  AutoTaggingFolderRow,
  AutoTaggingViewRow,
  AutoTaggingContentEntityRow,
  AutoTaggingContentChunkRow,
} from "./types";
import {
  getActiveRules,
  getRulesByIdsForUser,
} from "./auto-tagging-rule-storage";
import {
  getTagIdsByUserLibraryIds,
  getTagIdsByContentEntityIds,
  getTagClassificationRevisionsByContentEntityIds,
  getRelevanceClassificationsByContentEntityIds,
  upsertRelevanceClassifications,
  removeTagsFromContentEntity,
  listTagTargetContentEntityIds,
  getContentTagIds,
  addTagsToContentEntity,
} from "./auto-tagging-tag-storage";
import {
  upsertBackfillQueueRows,
  listBackfillQueue,
  claimBackfillRequests,
  listFailedAutoTaggingRows,
  listAutoTaggingOutcomeRows,
} from "./auto-tagging-backfill-queue-storage";
import {
  getContentType,
  listSavedBackfillRows,
  listReadableContentEntityIds,
  listContentEntityBackfillRows,
  listUserLibraryContentEntityIds,
  getContentEntityRow,
  listContentEntityRows,
  listIndexedChunkRows,
  listAnnotationReferenceTargetIds,
  listSelectorIds,
  listRelationshipTargetIds,
  listPdfPageTexts,
  getSavedUserIdsForContentEntity,
} from "./auto-tagging-content-storage";
import {
  listBackfillFolderRows,
  getBackfillView,
  getSharedViewResourceId,
  hasActiveSharedViewGrant,
  listViewExpressionContentEntityIds,
  listConnectedAiRuntimeConnections,
} from "./auto-tagging-backfill-target-storage";

export type * from "./types";

/**
 * The storage of the auto-tagging feature. The queries are in the storage
 * files by topic; each one takes the database client.
 */
export class AutoTaggingStorage {
  constructor(private readonly db: BackendDatabaseClient) {}

  getContentType(contentEntityId: string): Promise<string | null> {
    return getContentType(this.db, contentEntityId);
  }

  getActiveRules(userId: string): Promise<AutoTagRuleRow[]> {
    return getActiveRules(this.db, userId);
  }

  getEnabledRulesByIds(params: {
    userId: string;
    ruleIds: string[];
  }): Promise<AutoTagRuleRow[]> {
    return getRulesByIdsForUser(this.db, { ...params, enabledOnly: true });
  }

  getTagIdsByUserLibraryIds(
    userLibraryIds: string[],
  ): Promise<Map<string, Set<string>>> {
    return getTagIdsByUserLibraryIds(this.db, userLibraryIds);
  }

  getTagIdsByContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<Map<string, Set<string>>> {
    return getTagIdsByContentEntityIds(this.db, params);
  }

  getTagClassificationRevisionsByContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
    tagIds: string[];
  }): Promise<Map<string, Map<string, number | null>>> {
    return getTagClassificationRevisionsByContentEntityIds(this.db, params);
  }

  getRelevanceClassificationsByContentEntityIds(params: {
    ruleId: string;
    contentEntityIds: string[];
  }): Promise<
    Map<string, { revision: number; relevanceScore: number | null }>
  > {
    return getRelevanceClassificationsByContentEntityIds(this.db, params);
  }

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
  }): Promise<void> {
    return upsertRelevanceClassifications(this.db, params);
  }

  removeTagsFromContentEntity(params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
  }): Promise<void> {
    return removeTagsFromContentEntity(this.db, params);
  }

  upsertBackfillQueueRows(params: {
    userId: string;
    ruleId: string;
    target: AutoTaggingBackfillTarget;
    batchId: string;
    candidates: AutoTaggingBackfillCandidate[];
  }): Promise<AutoTaggingBackfillQueueUpsertResult> {
    return upsertBackfillQueueRows(this.db, params);
  }

  listBackfillQueue(params: {
    userId: string;
    limit: number;
    offset: number;
    includeCompleted: boolean;
  }): Promise<AutoTaggingBackfillQueueItem[]> {
    return listBackfillQueue(this.db, params);
  }

  claimBackfillRequests(params: {
    limit: number;
    staleAfterMinutes: number;
  }): Promise<AutoTaggingBackfillClaim[]> {
    return claimBackfillRequests(this.db, params);
  }

  listSavedBackfillRows(params: {
    userId: string;
    contentEntityIds?: string[];
  }): Promise<AutoTaggingBackfillRow[]> {
    return listSavedBackfillRows(this.db, params);
  }

  /** The subset of ids the user may read. Owning a rule grants no content. */
  listReadableContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<string[]> {
    return listReadableContentEntityIds(this.db, params);
  }

  listContentEntityBackfillRows(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<AutoTaggingBackfillRow[]> {
    return listContentEntityBackfillRows(this.db, params);
  }

  listBackfillFolderRows(folderIds: string[]): Promise<AutoTaggingFolderRow[]> {
    return listBackfillFolderRows(this.db, folderIds);
  }

  listTagTargetContentEntityIds(params: {
    userId: string;
    tagIds: string[];
  }): Promise<string[]> {
    return listTagTargetContentEntityIds(this.db, params);
  }

  getBackfillView(viewId: string): Promise<AutoTaggingViewRow | null> {
    return getBackfillView(this.db, viewId);
  }

  getSharedViewResourceId(viewId: string): Promise<string | null> {
    return getSharedViewResourceId(this.db, viewId);
  }

  hasActiveSharedViewGrant(params: {
    userId: string;
    sharedResourceId: string;
  }): Promise<boolean> {
    return hasActiveSharedViewGrant(this.db, params);
  }

  listViewExpressionContentEntityIds(params: {
    expression: unknown;
    viewOwnerId: string;
    tagUserIds: string[];
    universeContentEntityIds: string[];
  }): Promise<string[]> {
    return listViewExpressionContentEntityIds(this.db, params);
  }

  listUserLibraryContentEntityIds(userId: string): Promise<string[]> {
    return listUserLibraryContentEntityIds(this.db, userId);
  }

  listFailedAutoTaggingRows(params: {
    userId: string;
    failedSince?: string;
  }): Promise<AutoTaggingFailedStageRow[]> {
    return listFailedAutoTaggingRows(this.db, params);
  }

  /** Reads the user's auto-tagging outcomes in ID batches, subject to the PostgREST row limit per query. */
  listAutoTaggingOutcomeRows(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<AutoTaggingOutcomeRow[]> {
    return listAutoTaggingOutcomeRows(this.db, params);
  }

  /**
   * Connected AI runtime accounts, without credentials. `connectedSince`
   * keeps only accounts validated (or reconnected) at or after that time.
   */
  listConnectedAiRuntimeConnections(params: {
    userId?: string;
    connectedSince?: string;
  }): Promise<AutoTaggingConnectedAccountRow[]> {
    return listConnectedAiRuntimeConnections(this.db, params);
  }

  getContentTagIds(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<string[]> {
    return getContentTagIds(this.db, params);
  }

  getContentEntityRow(
    contentEntityId: string,
  ): Promise<AutoTaggingContentEntityRow | null> {
    return getContentEntityRow(this.db, contentEntityId);
  }

  listContentEntityRows(
    contentEntityIds: string[],
  ): Promise<AutoTaggingContentEntityRow[]> {
    return listContentEntityRows(this.db, contentEntityIds);
  }

  listIndexedChunkRows(
    contentEntityIds: string[],
  ): Promise<AutoTaggingContentChunkRow[]> {
    return listIndexedChunkRows(this.db, contentEntityIds);
  }

  listAnnotationReferenceTargetIds(contentEntityId: string): Promise<string[]> {
    return listAnnotationReferenceTargetIds(this.db, contentEntityId);
  }

  listSelectorIds(contentEntityIds: string[]): Promise<string[]> {
    return listSelectorIds(this.db, contentEntityIds);
  }

  listRelationshipTargetIds(sourceIds: string[]): Promise<string[]> {
    return listRelationshipTargetIds(this.db, sourceIds);
  }

  listPdfPageTexts(contentEntityId: string): Promise<string[]> {
    return listPdfPageTexts(this.db, contentEntityId);
  }

  getSavedUserIdsForContentEntity(contentEntityId: string): Promise<string[]> {
    return getSavedUserIdsForContentEntity(this.db, contentEntityId);
  }

  addTagsToContentEntity(params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
    tagConfidences?: Record<string, number>;
    tagReasons?: Record<string, string>;
    tagClassificationRevisions?: Record<string, number>;
  }): Promise<void> {
    return addTagsToContentEntity(this.db, params);
  }
}
