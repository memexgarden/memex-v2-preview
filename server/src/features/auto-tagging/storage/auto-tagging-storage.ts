import type { Effect } from "effect";
import type { BackendDatabaseClient } from "../../core/database/database";
import type {
  AutoTaggingBackfillQueueItem,
  AutoTaggingBackfillTarget,
} from "@app/common/features/auto-tagging/types";
import type {
  AutoTagRuleRow,
  AutoTaggingBackfillCandidate,
  AutoTaggingBackfillRow,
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
  listFailedAutoTaggingRows,
  listAutoTaggingOutcomeRows,
} from "./auto-tagging-backfill-queue-storage";
import {
  failQueuedBackfillRows,
  listUnfinishedBackfillRequestIds,
  listUnfinishedBackfills,
} from "./auto-tagging-backfill-run-storage";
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

  getEnabledRulesByIds(params: {
    userId: string;
    ruleIds: string[];
  }): Promise<AutoTagRuleRow[]> {
    return getRulesByIdsForUser(this.deps.db, { ...params, enabledOnly: true });
  }

  getTagIdsByUserLibraryIds(
    userLibraryIds: string[],
  ): Promise<Map<string, Set<string>>> {
    return getTagIdsByUserLibraryIds(this.deps.db, userLibraryIds);
  }

  getTagIdsByContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<Map<string, Set<string>>> {
    return getTagIdsByContentEntityIds(this.deps.db, params);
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

  getRelevanceClassificationsByContentEntityIds(params: {
    ruleId: string;
    contentEntityIds: string[];
  }): Promise<
    Map<string, { revision: number; relevanceScore: number | null }>
  > {
    return getRelevanceClassificationsByContentEntityIds(this.deps.db, params);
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

  listBackfillQueue(params: {
    userId: string;
    limit: number;
    offset: number;
    includeCompleted: boolean;
  }): Promise<AutoTaggingBackfillQueueItem[]> {
    return listBackfillQueue(this.deps.db, params);
  }

  listUnfinishedBackfills(params: {
    updatedSince: string;
  }): Effect.Effect<string[], unknown> {
    return listUnfinishedBackfills(this.deps.db, params);
  }

  listUnfinishedBackfillRequestIds(params: {
    batchId: string;
  }): Effect.Effect<string[], unknown> {
    return listUnfinishedBackfillRequestIds(this.deps.db, params);
  }

  failQueuedBackfillRows(params: {
    batchId: string;
    message: string;
  }): Effect.Effect<void, unknown> {
    return failQueuedBackfillRows(this.deps.db, params);
  }

  listSavedBackfillRows(params: {
    userId: string;
    contentEntityIds?: string[];
  }): Promise<AutoTaggingBackfillRow[]> {
    return listSavedBackfillRows(this.deps.db, params);
  }

  /** The subset of ids the user may read. Owning a rule grants no content. */
  listReadableContentEntityIds(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<string[]> {
    return listReadableContentEntityIds(this.deps.db, params);
  }

  listContentEntityBackfillRows(params: {
    userId: string;
    contentEntityIds: string[];
  }): Promise<AutoTaggingBackfillRow[]> {
    return listContentEntityBackfillRows(this.deps.db, params);
  }

  listBackfillFolderRows(folderIds: string[]): Promise<AutoTaggingFolderRow[]> {
    return listBackfillFolderRows(this.deps.db, folderIds);
  }

  listTagTargetContentEntityIds(params: {
    userId: string;
    tagIds: string[];
  }): Promise<string[]> {
    return listTagTargetContentEntityIds(this.deps.db, params);
  }

  getBackfillView(viewId: string): Promise<AutoTaggingViewRow | null> {
    return getBackfillView(this.deps.db, viewId);
  }

  getSharedViewResourceId(viewId: string): Promise<string | null> {
    return getSharedViewResourceId(this.deps.db, viewId);
  }

  hasActiveSharedViewGrant(params: {
    userId: string;
    sharedResourceId: string;
  }): Promise<boolean> {
    return hasActiveSharedViewGrant(this.deps.db, params);
  }

  listViewExpressionContentEntityIds(params: {
    expression: unknown;
    viewOwnerId: string;
    tagUserIds: string[];
    universeContentEntityIds: string[];
  }): Promise<string[]> {
    return listViewExpressionContentEntityIds(this.deps.db, params);
  }

  listUserLibraryContentEntityIds(userId: string): Promise<string[]> {
    return listUserLibraryContentEntityIds(this.deps.db, userId);
  }

  listFailedAutoTaggingRows(params: {
    userId: string;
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

  /** Connected AI runtime accounts, without credentials. */
  listConnectedAiRuntimeConnections(params: {
    userId?: string;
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
  ): Promise<AutoTaggingContentEntityRow | null> {
    return getContentEntityRow(this.deps.db, contentEntityId);
  }

  listContentEntityRows(
    contentEntityIds: string[],
  ): Promise<AutoTaggingContentEntityRow[]> {
    return listContentEntityRows(this.deps.db, contentEntityIds);
  }

  listIndexedChunkRows(
    contentEntityIds: string[],
  ): Promise<AutoTaggingContentChunkRow[]> {
    return listIndexedChunkRows(this.deps.db, contentEntityIds);
  }

  listAnnotationReferenceTargetIds(contentEntityId: string): Promise<string[]> {
    return listAnnotationReferenceTargetIds(this.deps.db, contentEntityId);
  }

  listSelectorIds(contentEntityIds: string[]): Promise<string[]> {
    return listSelectorIds(this.deps.db, contentEntityIds);
  }

  listRelationshipTargetIds(sourceIds: string[]): Promise<string[]> {
    return listRelationshipTargetIds(this.deps.db, sourceIds);
  }

  listPdfPageTexts(contentEntityId: string): Promise<string[]> {
    return listPdfPageTexts(this.deps.db, contentEntityId);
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
