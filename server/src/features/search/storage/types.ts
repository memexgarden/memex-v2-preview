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
import type { SearchResultProjection } from "@app/common/features/search/utils/stream-search";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type {
  Tables,
  TablesInsert,
} from "@app/common/features/core/database/database.types";

export interface ChatThreadIndexingStorageInterface {
  /** Every write to a chat that search can show moves this time. */
  getThreadChangedAt(threadId: string): Effect.Effect<string | null, unknown>;
  listThreadIdsChangedSince(
    changedSince: string,
  ): Effect.Effect<string[], unknown>;
}

export interface SearchStorageInterface {
  readonly directQueries: DirectSearchQueries;
  libraryInvalidationTriggersReady(
    query: (sql: string) => Promise<{ rows: { ready: boolean }[] }>,
  ): Promise<boolean | undefined>;
  probeLibraryInvalidationConnection(
    query: (sql: string) => Promise<unknown>,
  ): Promise<unknown>;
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
  /** The library items with this external ID and one of these types, newest first. */
  listLibraryCopies(params: {
    userId: string;
    types: Tables<"content_entities">["type"][];
    externalId: string;
  }): Effect.Effect<
    {
      id: string;
      type: Tables<"content_entities">["type"];
      ownerId: string | null;
    }[],
    unknown
  >;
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
  readEmbeddingMetadata(
    contentId: string,
    ids: Iterable<string>,
  ): Effect.Effect<
    Array<{ id: string; metadata: CommonJson; updated_at: string }>,
    unknown
  >;
  saveEmbeddingMetadata(params: {
    id: string;
    contentId: string;
    updatedAt: string;
    metadata: CommonJson;
  }): Effect.Effect<void, unknown>;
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
  getPrimarySearchChunkAnchors(searchChunkIds: string[]): Effect.Effect<
    Array<{
      search_chunk_id: string;
      selector_content_entity_id: string;
    }>,
    unknown
  >;
  getContentEntityMetadataByIds(
    contentEntityIds: string[],
  ): Effect.Effect<Array<{ id: string; metadata: CommonJson | null }>, unknown>;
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
    };
  }): Promise<void>;
  listPdfProcessingRequestIds(
    entityId: string,
  ): Effect.Effect<string[], unknown>;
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
  getPdfDocumentPages(contentEntityId: string): Effect.Effect<
    Array<{
      page_number: number;
      text: string | null;
    }>,
    unknown
  >;
  enqueueNamedEntityIndexingJob(params: {
    entityId: string;
    userId: string;
    indexingGenerationId: string;
    maxAttempts: number;
  }): Promise<string>;
  getRelationshipSources(targetId: string): Promise<string[]>;
  getRelationshipsInvolvingContentEntity(
    contentEntityId: string,
  ): Effect.Effect<Array<{ source_id: string; target_id: string }>, unknown>;
  getContentEntitiesForSourceContext(contentEntityIds: string[]): Effect.Effect<
    Array<{
      id: string;
      type: string;
      metadata: CommonJson | null;
      external_id: string | null;
    }>,
    unknown
  >;
  getSelectorRows(
    selectorIds: string[],
  ): Promise<Array<{ id: string; metadata: CommonJson | null }>>;
  getSelectorMetadataRows(
    selectorIds: string[],
  ): Promise<Array<{ metadata: CommonJson | null }>>;
  getContentEntityId(contentEntityId: string): Promise<string | null>;
  getFirstRelationshipTarget(
    sourceId: string,
  ): Effect.Effect<string | null, unknown>;
  getContentEntityTypeAndMetadata(
    contentEntityId: string,
  ): Promise<{ type: string; metadata: CommonJson | null } | null>;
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
  ): Effect.Effect<Array<{ id: string; text: string }>, unknown>;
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
  deleteContentIndexSelectors(
    contentIds: string[],
  ): Effect.Effect<void, unknown>;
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
  getSyncTarget(): string;
  ensureCollection(): Effect.Effect<void, unknown>;
  upsertPoints(
    points: QdrantPoint[],
    updateMode?: "upsert" | "insert_only",
  ): Effect.Effect<void, unknown>;
  syncPoints(points: QdrantPoint[]): Effect.Effect<void, unknown>;
  readEmbeddingVectors(params: {
    ids: string[];
    contentId: string;
    revision: number;
  }): Effect.Effect<Map<string, number[]>, unknown>;
  updateDenseVectors(
    updates: QdrantDenseVectorUpdate[],
  ): Effect.Effect<string[], unknown>;
  deleteDenseVector(id: string): Effect.Effect<void, unknown>;
  deleteContentPoints(
    contentId: string,
    keepPointIds?: string[],
    maxRevision?: number,
  ): Effect.Effect<void, unknown>;
  deletePoints(ids: string[]): Effect.Effect<void, unknown>;
  setPayload(
    filter: QdrantFilter,
    payload: Partial<QdrantPayload>,
  ): Effect.Effect<void, unknown>;
  /**
   * Updates payload fields for all points of one content entity without
   * touching or re-uploading dense or sparse vectors.
   */
  setPayloadByContentId(
    contentId: string,
    payload: { user_ids: string[]; revision?: number },
    options?: { maxRevision?: number },
  ): Effect.Effect<void, unknown>;
  queryBatch(
    queries: QdrantSearchQuery[],
  ): Effect.Effect<QdrantSearchHit[][], unknown>;
  /**
   * Chunk ids and scores only. Reading point payloads is what makes Qdrant
   * reach the disk when its memory-mapped payload pages went cold.
   */
  queryChunkScores(
    query: QdrantSearchQuery,
  ): Effect.Effect<QdrantChunkScore[], unknown>;
  queryChunkScoresBatch(
    queries: QdrantSearchQuery[],
  ): Effect.Effect<QdrantChunkScore[][], unknown>;
  queryGroups(
    query: QdrantGroupedSearchQuery,
  ): Effect.Effect<QdrantSearchGroup[], unknown>;
  queryGroupsBatch(
    queries: QdrantGroupedSearchQuery[],
  ): Effect.Effect<QdrantSearchGroup[][], unknown>;
  getCollectionInfo(): Effect.Effect<QdrantCollectionInfo, unknown>;
  getMemoryMetrics(): Effect.Effect<Record<string, number>, unknown>;
  getMetrics(): Effect.Effect<string, unknown>;
  countPoints(filter?: QdrantFilter): Effect.Effect<number, unknown>;
  createSnapshot(): Effect.Effect<QdrantSnapshot, unknown>;
  listSnapshots(): Effect.Effect<QdrantSnapshot[], unknown>;
  deleteSnapshot(name: string): Effect.Effect<void, unknown>;
  warmLibraryIndex(filter: QdrantFilter): Effect.Effect<void, unknown>;
  warmConnection(options?: {
    timeoutMs?: number;
  }): Effect.Effect<void, unknown>;
}

export interface SearchViewKeywordsStorageInterface {
  listViewsByIds(
    viewIds: string[],
  ): Effect.Effect<ViewExpressionLookupRow[], unknown>;
  listAccessibleSharedViewIds(params: {
    userId: string;
    viewIds: string[];
  }): Effect.Effect<Set<string>, unknown>;
  listViewWriterUserIds(viewId: string): Effect.Effect<string[], unknown>;
  listUserLibraryContentIds(userId: string): Effect.Effect<string[], unknown>;
  listContentIdsByPositiveTagIds(
    tagIds: string[],
  ): Effect.Effect<string[], unknown>;
  isContentEntityInLibrary(params: {
    userId: string;
    contentEntityId: string;
  }): Effect.Effect<boolean, unknown>;
  hasAnyContentEntityTag(params: {
    contentEntityId: string;
    tagIds: string[];
  }): Effect.Effect<boolean, unknown>;
  evaluateViewExpressionContentIds(params: {
    expression: unknown;
    viewOwnerId: string;
    tagUserIds: string[];
    universeContentIds: string[];
  }): Effect.Effect<string[], unknown>;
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
