import type { Tables, TablesInsert } from "@app/common/storage/database.types";
import type { CommonJson } from "@app/common/storage/database-client-types";
import type { ChatMessageEntity } from "@app/common/features/page-interactions/types";
import {
  mapHybridSearchRowsToContentEntities,
  mapTagRowToEntity,
  mapSearchReferenceRows,
} from "@app/common/features/page-interactions/storage";
import type { SearchResultProjection } from "@app/common/features/search/utils/stream-search";
import type { SearchIncludeNotesOption } from "@app/common/features/cloud-functions/services/types";
import { fetchWithInFilter } from "@app/common/features/search/in-filter";
import { isUuidString } from "@app/common/features/page-interactions/id-policy";
import {
  type createDirectSearchQueries,
  isDirectPgSearchAvailable,
} from "../utils/pg-direct";
import { LIBRARY_INVALIDATION_TRIGGERS_READY_SQL } from "../utils/library-invalidation-trigger-sql";
import type { BackendDatabaseClient } from "../../core/database/database";
import * as entities from "./content-entity-indexing-storage";
import * as indexingWork from "./content-indexing-work-storage";
import * as embeddings from "./search-chunk-embedding-storage";
import * as chunks from "./search-chunk-storage";

type SearchRewriteCacheRow = Tables<"search_rewrite_cache">;
/** The arguments of a storage function after its database and settings. */
type Args<T> = T extends (first: never, ...args: infer Rest) => unknown
  ? Rest
  : never;

export class SearchStorage {
  constructor(
    private readonly db: BackendDatabaseClient,
    readonly directQueries: ReturnType<typeof createDirectSearchQueries>,
  ) {}

  async libraryInvalidationTriggersReady(
    query: (sql: string) => Promise<{ rows: { ready: boolean }[] }>,
  ): Promise<boolean | undefined> {
    // LISTEN also succeeds on a database that has no publishers yet.
    const triggers = await query(LIBRARY_INVALIDATION_TRIGGERS_READY_SQL);
    return triggers.rows[0]?.ready;
  }

  probeLibraryInvalidationConnection(
    query: (sql: string) => Promise<unknown>,
  ): Promise<unknown> {
    return query("SELECT 1");
  }

  /** The caller's RLS also permits tag definitions shared through a view. */
  async getBrowseTags(visibleTagIds: string[]) {
    return fetchWithInFilter({
      ids: visibleTagIds,
      fetchByIds: async (ids) => {
        const { data, error } = await this.db
          .from("user_tags")
          .select(
            "id,name,user_id,created_at,updated_at,special_type,tag_type,hidden,external_id,avatar_path",
          )
          .in("id", ids);
        if (error) throw error;
        return data.map(mapTagRowToEntity);
      },
    });
  }

  /** Only pass root IDs returned by the authenticated page read. */
  async getBrowseReferences(
    userId: string,
    pageIds: string[],
    includeNotes: SearchIncludeNotesOption | undefined,
    projection: SearchResultProjection,
  ) {
    const { data, error } = await this.db.rpc(
      "memex_library_browse_references",
      {
        p_user_id: userId,
        p_page_ids: pageIds,
        p_include_notes: includeNotes ?? false,
      },
    );
    if (error) throw error;
    const { referencedEntities, referencesByContentEntityId } =
      mapSearchReferenceRows(
        data.map((row) => ({ ...row, entity: { id: row.result_id } })),
        projection,
      );
    const roots = new Set(pageIds);
    return {
      referencedEntities: referencedEntities.filter(
        (entity) => !roots.has(entity.id),
      ),
      referencesByResultId: referencesByContentEntityId,
    };
  }

  async getSavedSocialTargetIds(sourceLibraryId: string): Promise<string[]> {
    const { data, error } = await this.db
      .from("user_content_entity_references")
      .select(
        "target:user_content_entities!user_content_entity_references_target_owned_fk(content_id)",
      )
      .eq("source_library_id", sourceLibraryId)
      .not("social_reference_id", "is", null);
    if (error) throw error;
    return data.map(({ target }) => target.content_id);
  }

  async getSocialBacklinks(
    userId: string,
    targets: Map<string, string>,
    projection?: SearchResultProjection,
  ) {
    const { data, error } = await this.db.rpc("memex_search_social_backlinks", {
      p_user_id: userId,
      p_target_ids: [...targets.keys()],
    });
    if (error) throw error;
    const mapped = mapSearchReferenceRows(
      data.map((row) => ({ ...row, entity: { id: row.target_id } })),
      projection,
    );
    return {
      referencedEntities: mapped.referencedEntities,
      referencesByContentEntityId: Object.fromEntries(
        Object.entries(mapped.referencesByContentEntityId).map(([id, refs]) => [
          targets.get(id) ?? id,
          refs,
        ]),
      ),
    };
  }

  async getRankedPageEntities(userId: string, ids: string[], compact: boolean) {
    const contentIds = [...new Set(ids.filter(isUuidString))];
    if (!contentIds.length) return [];
    const args = {
      p_user_id: userId,
      p_entity_ids: contentIds,
      p_content_types: [],
      p_include_selectors: false,
    };
    const loadRows = async () => {
      if (isDirectPgSearchAvailable()) {
        // Backend and Edge storage both receive the service-role client.
        const load = compact
          ? this.directQueries.callGetContentEntitiesSearchHydrationDirect
          : this.directQueries.callGetContentEntitiesDirect;
        return load(args, { role: "service_role" });
      }
      const { data, error } = await this.db.rpc(
        compact
          ? "get_content_entities_search_hydration"
          : "get_content_entities",
        args,
      );
      if (error) throw error;
      return data ?? [];
    };
    const [rows, tags] = await Promise.all([
      loadRows(),
      this.db.rpc("get_accessible_content_entity_tags", {
        p_user_id: userId,
        p_content_entity_ids: contentIds,
      }),
    ]);
    if (tags.error) throw tags.error;
    const byContentId = new Map(
      tags.data?.map((row) => [row.content_entity_id, row]),
    );
    // The shared mapper normalizes web, selector and annotation payloads.
    const { results } = mapHybridSearchRowsToContentEntities(
      rows.map(({ payload }) => ({
        payload,
        fts_score: 0,
        vector_score: 0,
        matched_source_content_id: null,
      })),
    );
    const byId = new Map(
      results.map((entity) => {
        const tag = byContentId.get(entity.id);
        return [
          entity.id,
          {
            ...entity,
            tag_ids: tag?.tag_ids ?? [],
            tag_ratings: (tag?.tag_ratings ?? {}) as Record<
              string,
              number | null
            >,
          },
        ];
      }),
    );
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  async warmConnection(options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<void> {
    const timeoutMs = options?.timeoutMs ?? 2_500;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new Error(
        "Search database warm-up timeout must be a positive integer",
      );
    }
    const controller = new AbortController();
    let timedOut = false;
    const onParentAbort = () => controller.abort();
    if (options?.signal) {
      if (options.signal.aborted) {
        controller.abort();
      } else {
        options.signal.addEventListener("abort", onParentAbort, {
          once: true,
        });
      }
    }
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      // HEAD with limit(0) on a non-user singleton settings table warms
      // PostgREST DNS/TCP/TLS and DB pooling without touching user data.
      const { error } = await this.db
        .from("qdrant_search_sync_settings")
        .select("id", { head: true })
        .limit(0)
        .abortSignal(controller.signal);
      if (error) {
        if (timedOut) {
          throw new Error(
            `Search database warm-up timed out after ${timeoutMs}ms`,
          );
        }
        throw error;
      }
    } catch (error) {
      if (timedOut) {
        throw new Error(
          `Search database warm-up timed out after ${timeoutMs}ms`,
        );
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      options?.signal?.removeEventListener("abort", onParentAbort);
    }
  }

  async getQdrantContentRevision(contentEntityId: string): Promise<number> {
    const { data, error } = await this.db
      .from("qdrant_search_sync_queue")
      .select("revision")
      .eq("content_id", contentEntityId)
      .single();
    if (error) throw error;
    return data.revision;
  }

  async findQdrantContentRevision(
    contentEntityId: string,
  ): Promise<number | null> {
    const { data, error } = await this.db
      .from("qdrant_search_sync_queue")
      .select("revision")
      .eq("content_id", contentEntityId)
      .maybeSingle();
    if (error) throw error;
    return data?.revision ?? null;
  }

  async getQdrantContentUserIds(contentEntityId: string): Promise<string[]> {
    const { data, error } = await this.db.rpc(
      "qdrant_search_content_user_ids",
      { p_content_id: contentEntityId },
    );
    if (error) throw error;
    return Array.isArray(data)
      ? [
          ...new Set(data.filter((id): id is string => typeof id === "string")),
        ].sort()
      : [];
  }

  async markQdrantSearchContentIndexed(params: {
    contentId: string;
    revision: number;
  }): Promise<void> {
    const { error } = await this.db.rpc("mark_qdrant_search_content_indexed", {
      p_content_id: params.contentId,
      p_revision: params.revision,
    });
    if (error) throw error;
  }

  updateContentEntityMetadata(
    ...args: Args<typeof entities.updateContentEntityMetadata>
  ) {
    return entities.updateContentEntityMetadata(this.db, ...args);
  }

  getSearchChunks(...args: Args<typeof chunks.getSearchChunks>) {
    return chunks.getSearchChunks(this.db, ...args);
  }

  getSearchChunkReferenceRows(
    ...args: Args<typeof chunks.getSearchChunkReferenceRows>
  ) {
    return chunks.getSearchChunkReferenceRows(this.db, ...args);
  }

  getPrimarySearchChunkAnchors(
    ...args: Args<typeof chunks.getPrimarySearchChunkAnchors>
  ) {
    return chunks.getPrimarySearchChunkAnchors(this.db, ...args);
  }

  getContentEntityMetadataByIds(
    ...args: Args<typeof entities.getContentEntityMetadataByIds>
  ) {
    return entities.getContentEntityMetadataByIds(this.db, ...args);
  }

  getContentEntityUserId(
    ...args: Args<typeof entities.getContentEntityUserId>
  ) {
    return entities.getContentEntityUserId(this.db, ...args);
  }

  deletePdfEmbeddingJobs(
    ...args: Args<typeof indexingWork.deletePdfEmbeddingJobs>
  ) {
    return indexingWork.deletePdfEmbeddingJobs(this.db, ...args);
  }

  createPdfEmbeddingJobs(
    ...args: Args<typeof indexingWork.createPdfEmbeddingJobs>
  ) {
    return indexingWork.createPdfEmbeddingJobs(this.db, ...args);
  }

  getPdfEmbeddingJob(...args: Args<typeof indexingWork.getPdfEmbeddingJob>) {
    return indexingWork.getPdfEmbeddingJob(this.db, ...args);
  }

  updatePdfEmbeddingJob(
    ...args: Args<typeof indexingWork.updatePdfEmbeddingJob>
  ) {
    return indexingWork.updatePdfEmbeddingJob(this.db, ...args);
  }

  getContentEntityIdentity(
    ...args: Args<typeof entities.getContentEntityIdentity>
  ) {
    return entities.getContentEntityIdentity(this.db, ...args);
  }

  findContentEntityByTypeAndExternalId(
    ...args: Args<typeof entities.findContentEntityByTypeAndExternalId>
  ) {
    return entities.findContentEntityByTypeAndExternalId(this.db, ...args);
  }

  getPdfDocumentPages(...args: Args<typeof indexingWork.getPdfDocumentPages>) {
    return indexingWork.getPdfDocumentPages(this.db, ...args);
  }

  countPdfDocumentPages(
    ...args: Args<typeof indexingWork.countPdfDocumentPages>
  ) {
    return indexingWork.countPdfDocumentPages(this.db, ...args);
  }

  enqueueNamedEntityIndexingJob(
    ...args: Args<typeof indexingWork.enqueueNamedEntityIndexingJob>
  ) {
    return indexingWork.enqueueNamedEntityIndexingJob(this.db, ...args);
  }

  getRelationshipTargets(
    ...args: Args<typeof entities.getRelationshipTargets>
  ) {
    return entities.getRelationshipTargets(this.db, ...args);
  }

  getRelationshipSources(
    ...args: Args<typeof entities.getRelationshipSources>
  ) {
    return entities.getRelationshipSources(this.db, ...args);
  }

  getRelationshipSourcesForTargets(
    ...args: Args<typeof entities.getRelationshipSourcesForTargets>
  ) {
    return entities.getRelationshipSourcesForTargets(this.db, ...args);
  }

  getRelationshipsInvolvingContentEntity(
    ...args: Args<typeof entities.getRelationshipsInvolvingContentEntity>
  ) {
    return entities.getRelationshipsInvolvingContentEntity(this.db, ...args);
  }

  getContentEntitiesForSourceContext(
    ...args: Args<typeof entities.getContentEntitiesForSourceContext>
  ) {
    return entities.getContentEntitiesForSourceContext(this.db, ...args);
  }

  getContentEntitiesForAnnotation(
    ...args: Args<typeof entities.getContentEntitiesForAnnotation>
  ) {
    return entities.getContentEntitiesForAnnotation(this.db, ...args);
  }

  getSelectorRows(...args: Args<typeof entities.getSelectorRows>) {
    return entities.getSelectorRows(this.db, ...args);
  }

  getSelectorMetadataRows(
    ...args: Args<typeof entities.getSelectorMetadataRows>
  ) {
    return entities.getSelectorMetadataRows(this.db, ...args);
  }

  getExistingContentEntityIds(
    ...args: Args<typeof entities.getExistingContentEntityIds>
  ) {
    return entities.getExistingContentEntityIds(this.db, ...args);
  }

  getContentEntityId(...args: Args<typeof entities.getContentEntityId>) {
    return entities.getContentEntityId(this.db, ...args);
  }

  getFirstRelationshipTarget(
    ...args: Args<typeof entities.getFirstRelationshipTarget>
  ) {
    return entities.getFirstRelationshipTarget(this.db, ...args);
  }

  getContentEntityTypeAndMetadata(
    ...args: Args<typeof entities.getContentEntityTypeAndMetadata>
  ) {
    return entities.getContentEntityTypeAndMetadata(this.db, ...args);
  }

  clearSearchChunkEmbeddingsForEntityIds(
    ...args: Args<typeof embeddings.clearSearchChunkEmbeddingsForEntityIds>
  ) {
    return embeddings.clearSearchChunkEmbeddingsForEntityIds(this.db, ...args);
  }

  clearSearchChunkEmbeddingsForChunkIds(
    ...args: Args<typeof embeddings.clearSearchChunkEmbeddingsForChunkIds>
  ) {
    return embeddings.clearSearchChunkEmbeddingsForChunkIds(this.db, ...args);
  }

  getSearchChunkIdsForEntityIds(
    ...args: Args<typeof chunks.getSearchChunkIdsForEntityIds>
  ) {
    return chunks.getSearchChunkIdsForEntityIds(this.db, ...args);
  }

  updateSearchChunkEmbedding(
    ...args: Args<typeof embeddings.updateSearchChunkEmbedding>
  ) {
    return embeddings.updateSearchChunkEmbedding(this.db, ...args);
  }

  writeMissingSearchChunkEmbedding(
    ...args: Args<typeof embeddings.writeMissingSearchChunkEmbedding>
  ) {
    return embeddings.writeMissingSearchChunkEmbedding(this.db, ...args);
  }

  failSearchChunkEmbeddings(
    ...args: Args<typeof embeddings.failSearchChunkEmbeddings>
  ) {
    return embeddings.failSearchChunkEmbeddings(this.db, ...args);
  }

  skipSearchChunkEmbeddings(
    ...args: Args<typeof embeddings.skipSearchChunkEmbeddings>
  ) {
    return embeddings.skipSearchChunkEmbeddings(this.db, ...args);
  }

  getSearchChunkIdsMissingEmbeddings(
    ...args: Args<typeof embeddings.getSearchChunkIdsMissingEmbeddings>
  ) {
    return embeddings.getSearchChunkIdsMissingEmbeddings(this.db, ...args);
  }

  getRecentSearchChunkEmbeddingRows(
    ...args: Args<typeof embeddings.getRecentSearchChunkEmbeddingRows>
  ) {
    return embeddings.getRecentSearchChunkEmbeddingRows(this.db, ...args);
  }

  getIndexingContentEntity(
    ...args: Args<typeof entities.getIndexingContentEntity>
  ) {
    return entities.getIndexingContentEntity(this.db, ...args);
  }

  getContentEmbeddingQueueSummary(
    ...args: Args<typeof indexingWork.getContentEmbeddingQueueSummary>
  ) {
    return indexingWork.getContentEmbeddingQueueSummary(this.db, ...args);
  }

  listUnfinishedContentIndexingRequests(
    ...args: Args<typeof indexingWork.listUnfinishedContentIndexingRequests>
  ) {
    return indexingWork.listUnfinishedContentIndexingRequests(this.db, ...args);
  }

  listRunningContentIndexingEntityIds(
    ...args: Args<typeof indexingWork.listRunningContentIndexingEntityIds>
  ) {
    return indexingWork.listRunningContentIndexingEntityIds(this.db, ...args);
  }

  listEntitiesWithPendingSearchChunkEmbeddings() {
    return embeddings.listEntitiesWithPendingSearchChunkEmbeddings(this.db);
  }

  getSearchChunkIdsForSelector(
    ...args: Args<typeof chunks.getSearchChunkIdsForSelector>
  ) {
    return chunks.getSearchChunkIdsForSelector(this.db, ...args);
  }

  getSearchChunkMetadataByIds(
    ...args: Args<typeof chunks.getSearchChunkMetadataByIds>
  ) {
    return chunks.getSearchChunkMetadataByIds(this.db, ...args);
  }

  getSearchChunkTexts(...args: Args<typeof chunks.getSearchChunkTexts>) {
    return chunks.getSearchChunkTexts(this.db, ...args);
  }

  deleteSearchChunks(...args: Args<typeof chunks.deleteSearchChunks>) {
    return chunks.deleteSearchChunks(this.db, ...args);
  }

  upsertManualSelectorSearchChunk(
    ...args: Args<typeof chunks.upsertManualSelectorSearchChunk>
  ) {
    return chunks.upsertManualSelectorSearchChunk(this.db, ...args);
  }

  persistContentIndexChunkBatch(
    ...args: Args<typeof chunks.persistContentIndexChunkBatch>
  ) {
    return chunks.persistContentIndexChunkBatch(this.db, ...args);
  }

  cleanupStaleContentIndexRows(
    ...args: Args<typeof chunks.cleanupStaleContentIndexRows>
  ) {
    return chunks.cleanupStaleContentIndexRows(this.db, ...args);
  }

  hasPriorContentIndexRows(
    ...args: Args<typeof chunks.hasPriorContentIndexRows>
  ) {
    return chunks.hasPriorContentIndexRows(this.db, ...args);
  }

  async getValidRewriteCacheEntry(params: {
    userId: string;
    cacheKey: string;
    nowIso: string;
  }): Promise<Pick<
    SearchRewriteCacheRow,
    "rewrite_result" | "expires_at"
  > | null> {
    const { data, error } = await this.db
      .from("search_rewrite_cache")
      .select("rewrite_result, expires_at")
      .eq("user_id", params.userId)
      .eq("cache_key", params.cacheKey)
      .gt("expires_at", params.nowIso)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  }

  async upsertRewriteCacheEntry(params: {
    userId: string;
    cacheKey: string;
    normalizedQuery: string;
    searchMode: string;
    plannerContext: CommonJson;
    pipelineFingerprint: string;
    rewriteResult: CommonJson;
    expiresAt: string;
    nowIso: string;
  }): Promise<void> {
    const entry: TablesInsert<"search_rewrite_cache"> = {
      user_id: params.userId,
      cache_key: params.cacheKey,
      normalized_query: params.normalizedQuery,
      search_mode: params.searchMode,
      planner_context: params.plannerContext,
      pipeline_fingerprint: params.pipelineFingerprint,
      rewrite_result: params.rewriteResult,
      expires_at: params.expiresAt,
      updated_at: params.nowIso,
      last_used_at: params.nowIso,
    };
    const { error } = await this.db
      .from("search_rewrite_cache")
      .upsert(entry, { onConflict: "user_id,cache_key" });

    if (error) {
      throw error;
    }
  }

  /**
   * Changes whenever the user saves or removes library content. A ranked
   * search session is only valid for the marker it was created with.
   */
  async getUserLibraryChangeMarker(userId: string): Promise<string> {
    const { data, error } = await this.db
      .from("user_library_versions")
      .select("library_version")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return String(data?.library_version ?? 0);
  }

  /**
   * Returns the cached query embedding for a user, model, and normalized
   * query hash using the primary key index on search_query_embeddings.
   */
  async getSearchQueryEmbedding(params: {
    userId: string;
    model: string;
    queryHash: string;
    nowIso: string;
  }): Promise<number[] | undefined> {
    const { data, error } = await this.db
      .from("search_query_embeddings")
      .select("embedding")
      .eq("user_id", params.userId)
      .eq("model", params.model)
      .eq("query_hash", params.queryHash)
      .gt("expires_at", params.nowIso)
      .maybeSingle();

    if (error) {
      throw error;
    }

    const embedding = data?.embedding;
    return Array.isArray(embedding) &&
      embedding.every((value) => typeof value === "number")
      ? embedding
      : undefined;
  }

  async upsertSearchQueryEmbedding(params: {
    userId: string;
    model: string;
    queryHash: string;
    embedding: number[];
    expiresAt: string;
    nowIso: string;
  }): Promise<void> {
    const entry: TablesInsert<"search_query_embeddings"> = {
      user_id: params.userId,
      model: params.model,
      query_hash: params.queryHash,
      embedding: params.embedding,
      last_used_at: params.nowIso,
      expires_at: params.expiresAt,
    };
    const { error } = await this.db
      .from("search_query_embeddings")
      .upsert(entry, { onConflict: "user_id,model,query_hash" });

    if (error) {
      throw error;
    }
  }

  async getChatThreadMessages(
    threadId: string,
  ): Promise<Array<ChatMessageEntity & { sequence?: number }>> {
    const pageSize = 1000;
    const messages: Array<ChatMessageEntity & { sequence?: number }> = [];
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this.db
        .from("chat_thread_messages")
        .select(
          "id, sequence, role, type, created_at, thread_id, resource_id, content",
        )
        .eq("thread_id", threadId)
        .eq("is_draft", false)
        .order("sequence", { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw error;
      const rows = data ?? [];
      messages.push(
        ...rows.map(
          (row) =>
            ({
              id: row.id,
              sequence: row.sequence,
              role: row.role,
              type: row.type,
              createdAt: row.created_at,
              threadId: row.thread_id,
              resourceId: row.resource_id,
              content: row.content,
            }) as unknown as ChatMessageEntity & {
              sequence?: number;
            },
        ),
      );
      if (rows.length < pageSize) break;
    }
    return messages;
  }

  deferPendingSearchChunkEmbeddings(
    ...args: Args<typeof embeddings.deferPendingSearchChunkEmbeddings>
  ) {
    return embeddings.deferPendingSearchChunkEmbeddings(this.db, ...args);
  }

  async hasUserProfile(userId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from("user_profiles")
      .select("id")
      .eq("id", userId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return Boolean(data?.id);
  }

  async listUserSearchIndexTargets(userId: string): Promise<{
    ownedContentIds: string[];
    libraryContentIds: string[];
  }> {
    const pageSize = 1000;
    const ownedIds = new Set<string>();
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this.db
        .from("content_entities")
        .select("id")
        .eq("user_id", userId)
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw error;
      const rows = data ?? [];
      for (const row of rows) {
        if (typeof row.id === "string" && row.id.length > 0) {
          ownedIds.add(row.id);
        }
      }
      if (rows.length < pageSize) break;
    }

    const libraryIds = new Set<string>();
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this.db
        .from("user_content_entities")
        .select("content_id")
        .eq("user_id", userId)
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw error;
      const rows = data ?? [];
      for (const row of rows) {
        if (typeof row.content_id === "string" && row.content_id.length > 0) {
          libraryIds.add(row.content_id);
        }
      }
      if (rows.length < pageSize) break;
    }

    return {
      ownedContentIds: [...ownedIds],
      libraryContentIds: [...libraryIds],
    };
  }
}
