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
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  getContentType(contentEntityId: string): Promise<string | null> {
    return getContentType(this.deps.db, contentEntityId);
  }

  getActiveRules(userId: string): Promise<AutoTagRuleRow[]> {
    return getActiveRules(this.deps.db, userId);
  }

  getEnabledRulesByIds(
    params: {
      userId: string;
      ruleIds: string[];
    },
    signal?: AbortSignal,
  ): Promise<AutoTagRuleRow[]> {
    return getRulesByIdsForUser(
      this.deps.db,
      { ...params, enabledOnly: true },
      signal,
    );
  }

  getTagIdsByUserLibraryIds(
    userLibraryIds: string[],
  ): Promise<Map<string, Set<string>>> {
    return getTagIdsByUserLibraryIds(this.deps.db, userLibraryIds);
  }

  getTagIdsByContentEntityIds(
    params: {
      userId: string;
      contentEntityIds: string[];
    },
    signal?: AbortSignal,
  ): Promise<Map<string, Set<string>>> {
    return getTagIdsByContentEntityIds(this.deps.db, params, signal);
  }

  getTagClassificationRevisionsByContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
    tagIds: string[];
  }): Promise<Map<string, Map<string, number | null>>> {
    return getTagClassificationRevisionsByContentEntityIds(
      this.deps.db,
      params,
    );
  }

  getRelevanceClassificationsByContentEntityIds(
    params: {
      ruleId: string;
      contentEntityIds: string[];
    },
    signal?: AbortSignal,
  ): Promise<Map<string, { revision: number; relevanceScore: number | null }>> {
    return getRelevanceClassificationsByContentEntityIds(
      this.deps.db,
      params,
      signal,
    );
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
    return upsertRelevanceClassifications(this.deps.db, params);
  }

  removeTagsFromContentEntity(params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
  }): Promise<void> {
    return removeTagsFromContentEntity(this.deps.db, params);
  }

  upsertBackfillQueueRows(params: {
    userId: string;
    ruleId: string;
    target: AutoTaggingBackfillTarget;
    batchId: string;
    candidates: AutoTaggingBackfillCandidate[];
  }): Promise<AutoTaggingBackfillQueueUpsertResult> {
    return upsertBackfillQueueRows(this.deps.db, params);
  }

  listBackfillQueue(
    params: {
      userId: string;
      limit: number;
      offset: number;
      includeCompleted: boolean;
    },
    signal?: AbortSignal,
  ): Promise<AutoTaggingBackfillQueueItem[]> {
    return listBackfillQueue(this.deps.db, params, signal);
  }

  claimBackfillRequests(params: {
    limit: number;
    staleAfterMinutes: number;
  }): Promise<AutoTaggingBackfillClaim[]> {
    return claimBackfillRequests(this.deps.db, params);
  }

  listSavedBackfillRows(
    params: {
      userId: string;
      contentEntityIds?: string[];
    },
    signal?: AbortSignal,
  ): Promise<AutoTaggingBackfillRow[]> {
    return listSavedBackfillRows(this.deps.db, params, signal);
  }

  /** The subset of ids the user may read. Owning a rule grants no content. */
  listReadableContentEntityIds(
    params: {
      userId: string;
      contentEntityIds: string[];
    },
    signal?: AbortSignal,
  ): Promise<string[]> {
    return listReadableContentEntityIds(this.deps.db, params, signal);
  }

  listContentEntityBackfillRows(
    params: {
      userId: string;
      contentEntityIds: string[];
    },
    signal?: AbortSignal,
  ): Promise<AutoTaggingBackfillRow[]> {
    return listContentEntityBackfillRows(this.deps.db, params, signal);
  }

  listBackfillFolderRows(
    folderIds: string[],
    signal?: AbortSignal,
  ): Promise<AutoTaggingFolderRow[]> {
    return listBackfillFolderRows(this.deps.db, folderIds, signal);
  }

  listTagTargetContentEntityIds(
    params: {
      userId: string;
      tagIds: string[];
    },
    signal?: AbortSignal,
  ): Promise<string[]> {
    return listTagTargetContentEntityIds(this.deps.db, params, signal);
  }

  getBackfillView(
    viewId: string,
    signal?: AbortSignal,
  ): Promise<AutoTaggingViewRow | null> {
    return getBackfillView(this.deps.db, viewId, signal);
  }

  getSharedViewResourceId(
    viewId: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    return getSharedViewResourceId(this.deps.db, viewId, signal);
  }

  hasActiveSharedViewGrant(
    params: {
      userId: string;
      sharedResourceId: string;
    },
    signal?: AbortSignal,
  ): Promise<boolean> {
    return hasActiveSharedViewGrant(this.deps.db, params, signal);
  }

  listViewExpressionContentEntityIds(
    params: {
      expression: unknown;
      viewOwnerId: string;
      tagUserIds: string[];
      universeContentEntityIds: string[];
    },
    signal?: AbortSignal,
  ): Promise<string[]> {
    return listViewExpressionContentEntityIds(this.deps.db, params, signal);
  }

  listUserLibraryContentEntityIds(
    userId: string,
    signal?: AbortSignal,
  ): Promise<string[]> {
    return listUserLibraryContentEntityIds(this.deps.db, userId, signal);
  }

  listFailedAutoTaggingRows(params: {
    userId: string;
    failedSince?: string;
  }): Promise<AutoTaggingFailedStageRow[]> {
    return listFailedAutoTaggingRows(this.deps.db, params);
  }

  /** Reads the user's auto-tagging outcomes in ID batches, subject to the PostgREST row limit per query. */
  listAutoTaggingOutcomeRows(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<AutoTaggingOutcomeRow[]> {
    return listAutoTaggingOutcomeRows(this.deps.db, params);
  }

  /**
   * Connected AI runtime accounts, without credentials. `connectedSince`
   * keeps only accounts validated (or reconnected) at or after that time.
   */
  listConnectedAiRuntimeConnections(params: {
    userId?: string;
    connectedSince?: string;
  }): Promise<AutoTaggingConnectedAccountRow[]> {
    return listConnectedAiRuntimeConnections(this.deps.db, params);
  }

  getContentTagIds(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<string[]> {
    return getContentTagIds(this.deps.db, params);
  }

  getContentEntityRow(
    contentEntityId: string,
    signal?: AbortSignal,
  ): Promise<AutoTaggingContentEntityRow | null> {
    return getContentEntityRow(this.deps.db, contentEntityId, signal);
  }

  listContentEntityRows(
    contentEntityIds: string[],
    signal?: AbortSignal,
  ): Promise<AutoTaggingContentEntityRow[]> {
    return listContentEntityRows(this.deps.db, contentEntityIds, signal);
  }

  listIndexedChunkRows(
    contentEntityIds: string[],
    signal?: AbortSignal,
  ): Promise<AutoTaggingContentChunkRow[]> {
    return listIndexedChunkRows(this.deps.db, contentEntityIds, signal);
  }

  listAnnotationReferenceTargetIds(
    contentEntityId: string,
    signal?: AbortSignal,
  ): Promise<string[]> {
    return listAnnotationReferenceTargetIds(
      this.deps.db,
      contentEntityId,
      signal,
    );
  }

  listSelectorIds(
    contentEntityIds: string[],
    signal?: AbortSignal,
  ): Promise<string[]> {
    return listSelectorIds(this.deps.db, contentEntityIds, signal);
  }

  listRelationshipTargetIds(
    sourceIds: string[],
    signal?: AbortSignal,
  ): Promise<string[]> {
    return listRelationshipTargetIds(this.deps.db, sourceIds, signal);
  }

  listPdfPageTexts(
    contentEntityId: string,
    signal?: AbortSignal,
  ): Promise<string[]> {
    return listPdfPageTexts(this.deps.db, contentEntityId, signal);
  }

  getSavedUserIdsForContentEntity(contentEntityId: string): Promise<string[]> {
    return getSavedUserIdsForContentEntity(this.deps.db, contentEntityId);
  }

  addTagsToContentEntity(params: {
    userId: string;
    contentEntityId: string;
    tagIds: string[];
    tagConfidences?: Record<string, number>;
    tagReasons?: Record<string, string>;
    tagClassificationRevisions?: Record<string, number>;
  }): Promise<void> {
    return addTagsToContentEntity(this.deps.db, params);
  }
}
