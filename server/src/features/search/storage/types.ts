import type { Effect } from "effect";
import type {
  DirectSearchQueries,
  QdrantPoint,
  QdrantDenseVectorUpdate,
  QdrantFilter,
  QdrantPayload,
  QdrantSearchQuery,
  QdrantSearchHit,
  QdrantChunkScore,
  QdrantGroupedSearchQuery,
  QdrantSearchGroup,
  QdrantCollectionInfo,
  QdrantSnapshot,
} from "../types";
import type {
  TagEntity,
  ContentEntity,
  ContentEntityReference,
} from "@app/common/features/page-interactions/types";
import type { ChatMessageEntity } from "@app/common/features/ai-chat/types";
import type { SearchIncludeNotesOption } from "@app/common/features/cloud-functions/services/types";
import type { SearchResultProjection } from "@app/common/features/search/utils/stream-search";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type {
  Tables,
  TablesInsert,
} from "@app/common/features/core/database/database.types";

export interface ChatThreadIndexingStorageInterface {
  claimJobs(params?: {
    limit?: number;
    leaseDuration?: string;
  }): Promise<ChatThreadIndexingJob[]>;
  finishJob(params: {
    threadId: string;
    claimId: string;
    succeeded: boolean;
    errorMessage?: string;
    retryDelay?: string;
  }): Promise<boolean>;
}

export interface ChatThreadIndexingJob {
  thread_id: string;
  claim_id: string;
  claim_revision: number;
  attempts: number;
}

export interface SearchStorageInterface {
  readonly directQueries: DirectSearchQueries;
  libraryInvalidationTriggersReady(
    query: (sql: string) => Promise<{ rows: { ready: boolean }[] }>,
  ): Promise<boolean | undefined>;
  probeLibraryInvalidationConnection(
    query: (sql: string) => Promise<unknown>,
  ): Promise<unknown>;
  getBrowseTags(visibleTagIds: string[]): Promise<TagEntity[]>;
  getBrowseReferences(
    userId: string,
    pageIds: string[],
    includeNotes: SearchIncludeNotesOption | undefined,
    projection: SearchResultProjection,
  ): Promise<{
    referencedEntities: ContentEntity[];
    referencesByResultId: Record<
      string,
      { contentEntityIds: ContentEntityReference[]; tagIds: TagEntity["id"][] }
    >;
  }>;
  getSavedSocialTargetIds(sourceLibraryId: string): Promise<string[]>;
  getSocialBacklinks(
    userId: string,
    targets: Map<string, string>,
    projection?: SearchResultProjection,
  ): Promise<{
    referencedEntities: ContentEntity[];
    referencesByContentEntityId: Record<
      string,
      { contentEntityIds: ContentEntityReference[]; tagIds: TagEntity["id"][] }
    >;
  }>;
  getRankedPageEntities(
    userId: string,
    ids: string[],
    compact: boolean,
  ): Effect.Effect<
    Array<
      ContentEntity & {
        tag_ids: string[];
        tag_ratings: Record<string, number | null>;
      }
    >,
    unknown
  >;
  warmConnection(options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<void>;
  getQdrantContentRevision(contentEntityId: string): Promise<number>;
  findQdrantContentRevision(contentEntityId: string): Promise<number | null>;
  getQdrantContentUserIds(contentEntityId: string): Promise<string[]>;
  markQdrantSearchContentIndexed(params: {
    contentId: string;
    revision: number;
  }): Promise<void>;
  updateContentEntityMetadata(params: {
    contentEntityId: string;
    metadata: CommonJson;
  }): Promise<void>;
  getSearchChunks(params: {
    contentEntityId: string;
    searchChunkIds?: string[];
    onlyMissingEmbeddings?: boolean;
    onlyPendingEmbeddings?: boolean;
    ordinalStart?: number;
    ordinalEnd?: number;
  }): Promise<
    Array<{
      id: string;
      chunk_type: string;
      ordinal: number;
      text: string;
      metadata: CommonJson | null;
      embedding_status: string | null;
      model_version: string | null;
      embedding_updated_at: string | null;
    }>
  >;
  getSearchChunkReferenceRows(params: {
    contentEntityId: string;
    strategyKey: string;
    strategyVersion: number;
  }): Promise<
    Array<{
      id: string;
      ordinal: number;
      text: string;
      metadata: CommonJson;
      anchors: Array<{
        selector: {
          id: string;
          external_id: string | null;
          metadata: CommonJson;
        };
      }>;
    }>
  >;
  getPrimarySearchChunkAnchors(searchChunkIds: string[]): Promise<
    Array<{
      search_chunk_id: string;
      selector_content_entity_id: string;
    }>
  >;
  getContentEntityMetadataByIds(
    contentEntityIds: string[],
  ): Promise<Array<{ id: string; metadata: CommonJson | null }>>;
  getContentEntityUserId(contentEntityId: string): Promise<string | null>;
  deletePdfEmbeddingJobs(entityId: string): Promise<void>;
  createPdfEmbeddingJobs(
    rows: Array<{
      entity_id: string;
      user_id: string | null;
      chunk_index_start: number;
      batch_limit: number;
      status: "pending";
      attempts: number;
      max_attempts: number;
    }>,
  ): Promise<Array<{ id: string }>>;
  getPdfEmbeddingJob(jobId: string): Promise<{
    id: string;
    entity_id: string;
    user_id: string | null;
    chunk_index_start: number;
    batch_limit: number;
    status: string;
    attempts: number;
    max_attempts: number;
  } | null>;
  updatePdfEmbeddingJob(params: {
    jobId: string;
    patch: {
      status?: string;
      attempts?: number;
      started_at?: string | null;
      finished_at?: string | null;
      last_error?: string | null;
      next_retry_at?: string | null;
    };
  }): Promise<void>;
  getContentEntityIdentity(contentEntityId: string): Promise<{
    id: string;
    type: string;
    user_id: string | null;
  } | null>;
  findContentEntityByTypeAndExternalId(params: {
    type: Tables<"content_entities">["type"];
    externalId: string;
  }): Promise<{
    id: string;
    metadata: CommonJson | null;
    lifecycle_status: string | null;
  } | null>;
  getPdfDocumentPages(contentEntityId: string): Promise<
    Array<{
      page_number: number;
      text: string | null;
    }>
  >;
  countPdfDocumentPages(contentEntityId: string): Promise<number>;
  enqueueNamedEntityIndexingJob(params: {
    entityId: string;
    userId: string;
    indexingGenerationId: string;
    maxAttempts: number;
  }): Promise<void>;
  getRelationshipTargets(
    sourceId: string,
    relationshipType?: "reference",
  ): Promise<string[]>;
  getRelationshipSources(targetId: string): Promise<string[]>;
  getRelationshipSourcesForTargets(
    targetIds: string[],
  ): Promise<Array<{ source_id: string | null; target_id: string }>>;
  getRelationshipsInvolvingContentEntity(
    contentEntityId: string,
  ): Promise<Array<{ source_id: string; target_id: string }>>;
  getContentEntitiesForSourceContext(contentEntityIds: string[]): Promise<
    Array<{
      id: string;
      type: string;
      metadata: CommonJson | null;
      external_id: string | null;
    }>
  >;
  getContentEntitiesForAnnotation(
    contentEntityIds: string[],
  ): Promise<Array<{ id: string; type: string; metadata: CommonJson | null }>>;
  getSelectorRows(
    selectorIds: string[],
  ): Promise<Array<{ id: string; metadata: CommonJson | null }>>;
  getSelectorMetadataRows(
    selectorIds: string[],
  ): Promise<Array<{ metadata: CommonJson | null }>>;
  getExistingContentEntityIds(contentEntityIds: string[]): Promise<string[]>;
  getContentEntityId(contentEntityId: string): Promise<string | null>;
  getFirstRelationshipTarget(sourceId: string): Promise<string | null>;
  getContentEntityTypeAndMetadata(
    contentEntityId: string,
  ): Promise<{ type: string; metadata: CommonJson | null } | null>;
  clearSearchChunkEmbeddingsForEntityIds(
    contentEntityIds: string[],
  ): Promise<void>;
  clearSearchChunkEmbeddingsForChunkIds(
    searchChunkIds: string[],
  ): Promise<void>;
  getSearchChunkIdsForEntityIds(contentEntityIds: string[]): Promise<string[]>;
  updateSearchChunkEmbedding(params: {
    searchChunkId: string;
    modelVersion: string;
    sourceText: string;
  }): Promise<boolean>;
  writeMissingSearchChunkEmbedding(params: {
    searchChunkId: string;
    contentEntityId: string;
    embedding: string;
    modelVersion: string;
    updatedAt: string;
    sourceText?: string;
  }): Promise<boolean>;
  failSearchChunkEmbeddings(params: {
    chunkIds: string[];
    errorMessage: string;
  }): Promise<void>;
  skipSearchChunkEmbeddings(params: {
    chunkIds: string[];
    reason: string;
  }): Promise<void>;
  getSearchChunkIdsMissingEmbeddings(
    searchChunkIds: string[],
  ): Promise<string[]>;
  getRecentSearchChunkEmbeddingRows(contentEntityIds: string[]): Promise<
    Array<{
      content_entity_id: string;
      embedding_updated_at: string | null;
    }>
  >;
  getIndexingContentEntity(contentEntityId: string): Promise<{
    id: string;
    type: string;
    metadata: CommonJson | null;
    lifecycle_status: string | null;
    user_id: string | null;
    external_id: string | null;
  } | null>;
  getContentEmbeddingQueueSummary(params: { entityId: string }): Promise<{
    active: number;
    cancelled: number;
    completed: number;
    failed: number;
    failed_chunk_id: string;
    failed_error: string;
    last_error: string;
    last_error_chunk_id: string;
    total: number;
  }>;
  listUnfinishedContentIndexingRequests(params: {
    updatedSince: string;
    excludedSource: string;
    excludedSourcePattern: string;
  }): Promise<
    Array<{
      id: string;
      content_entity_id: string;
      content_type: string | null;
      user_id: string | null;
      created_at: string;
    }>
  >;
  listRunningContentIndexingEntityIds(
    entityIds: string[],
  ): Promise<Set<string>>;
  listEntitiesWithPendingSearchChunkEmbeddings(): Promise<
    Array<{ entityId: string; userId: string | null }>
  >;
  getSearchChunkIdsForSelector(selectorId: string): Promise<string[]>;
  getSearchChunkMetadataByIds(
    searchChunkIds: string[],
  ): Promise<Array<{ id: string; metadata: CommonJson | null }>>;
  getSearchChunkTexts(
    searchChunkIds: string[],
  ): Promise<Array<{ id: string; text: string }>>;
  deleteSearchChunks(searchChunkIds: string[]): Promise<void>;
  upsertManualSelectorSearchChunk(params: {
    searchChunk: TablesInsert<"content_search_chunks">;
    anchor: TablesInsert<"content_search_chunk_anchors">;
  }): Promise<void>;
  persistContentIndexChunkBatch(params: {
    parentContentEntityId: string;
    userId?: string | null;
    selectorRows: CommonJson;
    relationshipRows: CommonJson;
    searchChunkRows: CommonJson;
    anchorRows: CommonJson;
    embeddingJobs: CommonJson;
  }): Promise<void>;
  cleanupStaleContentIndexRows(params: {
    parentContentEntityId: string;
    keepSearchChunkIds: string[];
    keepSelectorContentIds: string[];
    pruneStaleSelectorRows: boolean;
  }): Promise<void>;
  hasPriorContentIndexRows(params: {
    parentContentEntityId: string;
    pruneStaleSelectorRows: boolean;
  }): Promise<boolean>;
  getValidRewriteCacheEntry(params: {
    userId: string;
    cacheKey: string;
    nowIso: string;
  }): Promise<Pick<
    SearchRewriteCacheRow,
    "rewrite_result" | "expires_at"
  > | null>;
  upsertRewriteCacheEntry(params: {
    userId: string;
    cacheKey: string;
    normalizedQuery: string;
    searchMode: string;
    plannerContext: CommonJson;
    pipelineFingerprint: string;
    rewriteResult: CommonJson;
    expiresAt: string;
    nowIso: string;
  }): Promise<void>;
  /**
   * Changes whenever the user saves or removes library content. A ranked
   * search session is only valid for the marker it was created with.
   */
  getUserLibraryChangeMarker(userId: string): Promise<string>;
  getSearchQueryEmbedding(params: {
    userId: string;
    model: string;
    queryHash: string;
    nowIso: string;
  }): Promise<number[] | undefined>;
  upsertSearchQueryEmbedding(params: {
    userId: string;
    model: string;
    queryHash: string;
    embedding: number[];
    expiresAt: string;
    nowIso: string;
  }): Promise<void>;
  getChatThreadMessages(
    threadId: string,
  ): Promise<Array<ChatMessageEntity & { sequence?: number }>>;
  deferPendingSearchChunkEmbeddings(params: {
    contentEntityId: string;
    searchChunkIds: string[];
    nextRetryAt: string;
  }): Promise<void>;
  hasUserProfile(userId: string): Promise<boolean>;
  listUserSearchIndexTargets(userId: string): Promise<{
    ownedContentIds: string[];
    libraryContentIds: string[];
  }>;
}

export type SearchRewriteCacheRow = Tables<"search_rewrite_cache">;

export interface QdrantSearchStorageInterface {
  getCollectionName(): string;
  getSyncTarget(): string;
  ensureCollection(): Promise<void>;
  upsertPoints(
    points: QdrantPoint[],
    updateMode?: "upsert" | "insert_only",
  ): Promise<void>;
  syncPoints(points: QdrantPoint[]): Promise<void>;
  getExistingPointIds(ids: string[]): Promise<Set<string>>;
  getDenseVectors(ids: string[]): Promise<Map<string, number[]>>;
  updateDenseVectors(updates: QdrantDenseVectorUpdate[]): Promise<void>;
  deleteDenseVectors(ids: string[]): Promise<void>;
  deleteContentPoints(
    contentId: string,
    keepPointIds?: string[],
    maxRevision?: number,
  ): Promise<void>;
  deletePoints(ids: string[]): Promise<void>;
  setPayload(
    filter: QdrantFilter,
    payload: Partial<QdrantPayload>,
  ): Promise<void>;
  /**
   * Updates payload fields for all points of one content entity without
   * touching or re-uploading dense or sparse vectors.
   */
  setPayloadByContentId(
    contentId: string,
    payload: { user_ids: string[]; revision?: number },
    options?: { maxRevision?: number },
  ): Promise<void>;
  queryBatch(
    queries: QdrantSearchQuery[],
    options?: { signal?: AbortSignal },
  ): Promise<QdrantSearchHit[][]>;
  /**
   * Chunk ids and scores only. Reading point payloads is what makes Qdrant
   * reach the disk when its memory-mapped payload pages went cold.
   */
  queryChunkScores(
    query: QdrantSearchQuery,
    options?: { signal?: AbortSignal },
  ): Promise<QdrantChunkScore[]>;
  queryGroups(
    query: QdrantGroupedSearchQuery,
    options?: { signal?: AbortSignal },
  ): Promise<QdrantSearchGroup[]>;
  queryGroupsBatch(
    queries: QdrantGroupedSearchQuery[],
    options?: { signal?: AbortSignal },
  ): Promise<QdrantSearchGroup[][]>;
  getCollectionInfo(): Promise<QdrantCollectionInfo>;
  getMemoryMetrics(): Promise<Record<string, number>>;
  getMetrics(): Promise<string>;
  countPoints(filter?: QdrantFilter): Promise<number>;
  createSnapshot(): Promise<QdrantSnapshot>;
  listSnapshots(): Promise<QdrantSnapshot[]>;
  deleteSnapshot(name: string): Promise<void>;
  warmLibraryIndex(filter: QdrantFilter, signal: AbortSignal): Promise<void>;
  warmConnection(options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<void>;
}

export interface SearchViewKeywordsStorageInterface {
  listViewsByIds(viewIds: string[]): Promise<ViewExpressionLookupRow[]>;
  listAccessibleSharedViewIds(params: {
    userId: string;
    viewIds: string[];
  }): Promise<Set<string>>;
  listViewWriterUserIds(viewId: string): Promise<string[]>;
  listUserLibraryContentIds(userId: string): Promise<string[]>;
  listContentIdsByPositiveTagIds(tagIds: string[]): Promise<string[]>;
  isContentEntityInLibrary(params: {
    userId: string;
    contentEntityId: string;
  }): Promise<boolean>;
  hasAnyContentEntityTag(params: {
    contentEntityId: string;
    tagIds: string[];
  }): Promise<boolean>;
  evaluateViewExpressionContentIds(params: {
    expression: unknown;
    viewOwnerId: string;
    tagUserIds: string[];
    universeContentIds: string[];
  }): Promise<string[]>;
}

export interface ViewExpressionLookupRow {
  id: string;
  userId: string;
  expression: unknown;
}

export interface QdrantSearchSyncStorageInterface {
  bindTarget(target: string): Promise<void>;
  claim(limit: number): Promise<QdrantSyncClaim[]>;
  getSource(
    claimId: string,
    cursor?: string,
    limit?: number,
  ): Promise<QdrantSyncSource | null>;
  beginWrite(claimId: string): Promise<boolean>;
  finish(
    claimId: string,
    success: boolean,
    errorMessage?: string,
  ): Promise<void>;
  configureScope(input: {
    userId?: string;
    fullCorpus?: boolean;
  }): Promise<void>;
  requestBackfill(): Promise<void>;
  advanceBackfill(limit: number): Promise<QdrantBackfillProgress>;
  status(): Promise<Record<string, unknown>>;
  coverage(): Promise<Record<string, unknown>>;
  recover(claimId: string, writersStopped: boolean): Promise<boolean>;
  rebindTarget(input: {
    expectedTarget: string;
    newTarget: string;
    writersStopped: boolean;
  }): Promise<void>;
  requeueSince(since: string): Promise<number>;
}

export interface QdrantSyncClaim {
  content_id: string;
  claim_id: string;
  revision: number;
}

export interface QdrantSyncSource {
  contentId: string;
  revision: number;
  syncMode: QdrantSyncMode;
  userIds: string[];
  hasMore: boolean;
  chunks: Array<{
    id: string;
    text: string;
    dense: number[] | null;
    payload: QdrantPayload;
  }>;
}

type QdrantSyncMode = "full" | "payload_only";

export interface QdrantBackfillProgress {
  enqueued: number;
  cursor: string | null;
  done: boolean;
  revision: number;
}
