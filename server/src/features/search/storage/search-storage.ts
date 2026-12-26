import { attempt } from "../../core/utils/attempt";
import { Effect } from "effect";
import { writePostgrestEffect } from "../../core/utils/postgrest-write";
import { readByIdsEffect } from "../../core/storage/read-by-ids";
import type { ChatMessageEntity } from "@app/common/features/ai-chat/types";
import type { createDirectSearchQueries } from "../utils/pg-direct";
import { LIBRARY_INVALIDATION_TRIGGERS_READY_SQL } from "../utils/library-invalidation-trigger-sql";
import type { BackendDatabaseClient } from "../../core/database/database";
import * as entities from "./content-entity-indexing-storage";
import * as indexingWork from "./content-indexing-work-storage";
import * as caches from "./search-cache-storage";
import * as embeddings from "./search-chunk-embedding-storage";
import * as chunks from "./search-chunk-storage";
import * as resultPages from "./search-result-page-storage";

/** The arguments of a storage function after its database and settings. */
type Args<T> = T extends (first: never, ...args: infer Rest) => unknown
  ? Rest
  : never;

export class SearchStorage {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      directQueries: ReturnType<typeof createDirectSearchQueries>;
    },
  ) {}

  get directQueries(): ReturnType<typeof createDirectSearchQueries> {
    return this.deps.directQueries;
  }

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

  async getSavedSocialTargetIds(sourceLibraryId: string): Promise<string[]> {
    const { data, error } = await this.deps.db
      .from("user_content_entity_references")
      .select(
        "target:user_content_entities!user_content_entity_references_target_owned_fk(content_id)",
      )
      .eq("source_library_id", sourceLibraryId)
      .not("social_reference_id", "is", null);
    if (error) throw error;
    return data.map(({ target }) => target.content_id);
  }

  getSocialBacklinks(...args: Args<typeof resultPages.getSocialBacklinks>) {
    return resultPages.getSocialBacklinks(this.deps.db, ...args);
  }

  getRankedPageEntities(userId: string, ids: string[], compact: boolean) {
    return resultPages.getRankedPageEntities(
      this.deps.db,
      this.directQueries,
      userId,
      ids,
      compact,
    );
  }

  listLibraryCopies(...args: Args<typeof resultPages.listLibraryCopies>) {
    return resultPages.listLibraryCopies(this.deps.db, ...args);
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
      const { error } = await this.deps.db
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
    const { data, error } = await this.deps.db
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
    const { data, error } = await this.deps.db
      .from("qdrant_search_sync_queue")
      .select("revision")
      .eq("content_id", contentEntityId)
      .maybeSingle();
    if (error) throw error;
    return data?.revision ?? null;
  }

  async getQdrantContentUserIds(contentEntityId: string): Promise<string[]> {
    const { data, error } = await this.deps.db.rpc(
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
    const { error } = await this.deps.db.rpc(
      "mark_qdrant_search_content_indexed",
      {
        p_content_id: params.contentId,
        p_revision: params.revision,
      },
    );
    if (error) throw error;
  }

  saveEmbeddingDigests(params: {
    revision: number;
    contentId: string;
    digests: Map<string, string>;
  }) {
    const { db } = this.deps;
    return Effect.gen({ self: this }, function* () {
      // Metadata can change while the provider computes the vectors.
      const rows = yield* readByIdsEffect(
        params.digests.keys(),
        (ids, signal) =>
          db
            .from("content_search_chunks")
            .select("id, metadata, updated_at")
            .eq("content_entity_id", params.contentId)
            .in("id", ids)
            .is("model_version", null)
            .abortSignal(signal),
      );
      // A slower worker must not replace evidence left by a newer revision.
      if (
        rows.some(
          ({ metadata }) =>
            metadata &&
            typeof metadata === "object" &&
            "embeddingDigest" in metadata,
        )
      ) {
        const current = yield* attempt(() =>
          this.getQdrantContentRevision(params.contentId),
        );
        if (current !== params.revision)
          return yield* Effect.fail(
            new Error("Chat embedding revision changed"),
          );
      }
      yield* Effect.forEach(
        rows,
        ({ id, metadata, updated_at }) => {
          if (
            !metadata ||
            typeof metadata !== "object" ||
            Array.isArray(metadata)
          )
            return Effect.fail(new Error("Invalid chat chunk metadata"));
          return writePostgrestEffect(() =>
            db
              .from("content_search_chunks")
              .update({
                metadata: {
                  ...metadata,
                  embeddingDigest: params.digests.get(id)!,
                },
              })
              .eq("id", id)
              .eq("content_entity_id", params.contentId)
              .eq("updated_at", updated_at)
              .is("model_version", null)
              .select("id")
              .single(),
          );
        },
        { concurrency: 4, discard: true },
      );
    });
  }

  getSearchChunks(...args: Args<typeof chunks.getSearchChunks>) {
    return chunks.getSearchChunks(this.deps.db, ...args);
  }

  getSearchChunkReferenceRows(
    ...args: Args<typeof chunks.getSearchChunkReferenceRows>
  ) {
    return chunks.getSearchChunkReferenceRows(this.deps.db, ...args);
  }

  getPrimarySearchChunkAnchors(
    ...args: Args<typeof chunks.getPrimarySearchChunkAnchors>
  ) {
    return chunks.getPrimarySearchChunkAnchors(this.deps.db, ...args);
  }

  getContentEntityMetadataByIds(
    ...args: Args<typeof entities.getContentEntityMetadataByIds>
  ) {
    return entities.getContentEntityMetadataByIds(this.deps.db, ...args);
  }

  getContentEntityUserId(
    ...args: Args<typeof entities.getContentEntityUserId>
  ) {
    return entities.getContentEntityUserId(this.deps.db, ...args);
  }

  deletePdfEmbeddingJobs(
    ...args: Args<typeof indexingWork.deletePdfEmbeddingJobs>
  ) {
    return indexingWork.deletePdfEmbeddingJobs(this.deps.db, ...args);
  }

  createPdfEmbeddingJobs(
    ...args: Args<typeof indexingWork.createPdfEmbeddingJobs>
  ) {
    return indexingWork.createPdfEmbeddingJobs(this.deps.db, ...args);
  }

  getPdfEmbeddingJob(...args: Args<typeof indexingWork.getPdfEmbeddingJob>) {
    return indexingWork.getPdfEmbeddingJob(this.deps.db, ...args);
  }

  updatePdfEmbeddingJob(
    ...args: Args<typeof indexingWork.updatePdfEmbeddingJob>
  ) {
    return indexingWork.updatePdfEmbeddingJob(this.deps.db, ...args);
  }

  listPdfProcessingRequestIds(
    ...args: Args<typeof indexingWork.listPdfProcessingRequestIds>
  ) {
    return indexingWork.listPdfProcessingRequestIds(this.deps.db, ...args);
  }

  getContentEntityIdentity(
    ...args: Args<typeof entities.getContentEntityIdentity>
  ) {
    return entities.getContentEntityIdentity(this.deps.db, ...args);
  }

  findContentEntityByTypeAndExternalId(
    ...args: Args<typeof entities.findContentEntityByTypeAndExternalId>
  ) {
    return entities.findContentEntityByTypeAndExternalId(this.deps.db, ...args);
  }

  getPdfDocumentPages(...args: Args<typeof indexingWork.getPdfDocumentPages>) {
    return indexingWork.getPdfDocumentPages(this.deps.db, ...args);
  }

  enqueueNamedEntityIndexingJob(
    ...args: Args<typeof indexingWork.enqueueNamedEntityIndexingJob>
  ) {
    return indexingWork.enqueueNamedEntityIndexingJob(this.deps.db, ...args);
  }

  getRelationshipSources(
    ...args: Args<typeof entities.getRelationshipSources>
  ) {
    return entities.getRelationshipSources(this.deps.db, ...args);
  }

  getRelationshipsInvolvingContentEntity(
    ...args: Args<typeof entities.getRelationshipsInvolvingContentEntity>
  ) {
    return entities.getRelationshipsInvolvingContentEntity(
      this.deps.db,
      ...args,
    );
  }

  getContentEntitiesForSourceContext(
    ...args: Args<typeof entities.getContentEntitiesForSourceContext>
  ) {
    return entities.getContentEntitiesForSourceContext(this.deps.db, ...args);
  }

  getSelectorRows(...args: Args<typeof entities.getSelectorRows>) {
    return entities.getSelectorRows(this.deps.db, ...args);
  }

  getSelectorMetadataRows(
    ...args: Args<typeof entities.getSelectorMetadataRows>
  ) {
    return entities.getSelectorMetadataRows(this.deps.db, ...args);
  }

  getContentEntityId(...args: Args<typeof entities.getContentEntityId>) {
    return entities.getContentEntityId(this.deps.db, ...args);
  }

  getFirstRelationshipTarget(
    ...args: Args<typeof entities.getFirstRelationshipTarget>
  ) {
    return entities.getFirstRelationshipTarget(this.deps.db, ...args);
  }

  getContentEntityTypeAndMetadata(
    ...args: Args<typeof entities.getContentEntityTypeAndMetadata>
  ) {
    return entities.getContentEntityTypeAndMetadata(this.deps.db, ...args);
  }

  updateSearchChunkEmbedding(
    ...args: Args<typeof embeddings.updateSearchChunkEmbedding>
  ) {
    return embeddings.updateSearchChunkEmbedding(this.deps.db, ...args);
  }

  writeMissingSearchChunkEmbedding(
    ...args: Args<typeof embeddings.writeMissingSearchChunkEmbedding>
  ) {
    return embeddings.writeMissingSearchChunkEmbedding(this.deps.db, ...args);
  }

  failSearchChunkEmbeddings(
    ...args: Args<typeof embeddings.failSearchChunkEmbeddings>
  ) {
    return embeddings.failSearchChunkEmbeddings(this.deps.db, ...args);
  }

  skipSearchChunkEmbeddings(
    ...args: Args<typeof embeddings.skipSearchChunkEmbeddings>
  ) {
    return embeddings.skipSearchChunkEmbeddings(this.deps.db, ...args);
  }

  getSearchChunkIdsMissingEmbeddings(
    ...args: Args<typeof embeddings.getSearchChunkIdsMissingEmbeddings>
  ) {
    return embeddings.getSearchChunkIdsMissingEmbeddings(this.deps.db, ...args);
  }

  getRecentSearchChunkEmbeddingRows(
    ...args: Args<typeof embeddings.getRecentSearchChunkEmbeddingRows>
  ) {
    return embeddings.getRecentSearchChunkEmbeddingRows(this.deps.db, ...args);
  }

  getIndexingContentEntity(
    ...args: Args<typeof entities.getIndexingContentEntity>
  ) {
    return entities.getIndexingContentEntity(this.deps.db, ...args);
  }

  getContentEmbeddingQueueSummary(
    ...args: Args<typeof indexingWork.getContentEmbeddingQueueSummary>
  ) {
    return indexingWork.getContentEmbeddingQueueSummary(this.deps.db, ...args);
  }

  listRunningContentIndexingEntityIds(
    ...args: Args<typeof indexingWork.listRunningContentIndexingEntityIds>
  ) {
    return indexingWork.listRunningContentIndexingEntityIds(
      this.deps.db,
      ...args,
    );
  }

  listEntitiesWithPendingSearchChunkEmbeddings() {
    return embeddings.listEntitiesWithPendingSearchChunkEmbeddings(
      this.deps.db,
    );
  }

  getSearchChunkIdsForSelector(
    ...args: Args<typeof chunks.getSearchChunkIdsForSelector>
  ) {
    return chunks.getSearchChunkIdsForSelector(this.deps.db, ...args);
  }

  getSearchChunkMetadataByIds(
    ...args: Args<typeof chunks.getSearchChunkMetadataByIds>
  ) {
    return chunks.getSearchChunkMetadataByIds(this.deps.db, ...args);
  }

  getSearchChunkTexts(...args: Args<typeof chunks.getSearchChunkTexts>) {
    return chunks.getSearchChunkTexts(this.deps.db, ...args);
  }

  deleteSearchChunks(...args: Args<typeof chunks.deleteSearchChunks>) {
    return chunks.deleteSearchChunks(this.deps.db, ...args);
  }

  upsertManualSelectorSearchChunk(
    ...args: Args<typeof chunks.upsertManualSelectorSearchChunk>
  ) {
    return chunks.upsertManualSelectorSearchChunk(this.deps.db, ...args);
  }

  persistContentIndexChunkBatch(
    ...args: Args<typeof chunks.persistContentIndexChunkBatch>
  ) {
    return chunks.persistContentIndexChunkBatch(this.deps.db, ...args);
  }

  cleanupStaleContentIndexRows(
    ...args: Args<typeof chunks.cleanupStaleContentIndexRows>
  ) {
    return chunks.cleanupStaleContentIndexRows(this.deps.db, ...args);
  }

  deleteContentIndexSelectors(
    ...args: Args<typeof chunks.deleteContentIndexSelectors>
  ) {
    return chunks.deleteContentIndexSelectors(this.deps.db, ...args);
  }

  hasPriorContentIndexRows(
    ...args: Args<typeof chunks.hasPriorContentIndexRows>
  ) {
    return chunks.hasPriorContentIndexRows(this.deps.db, ...args);
  }

  getValidRewriteCacheEntry(
    ...args: Args<typeof caches.getValidRewriteCacheEntry>
  ) {
    return caches.getValidRewriteCacheEntry(this.deps.db, ...args);
  }

  upsertRewriteCacheEntry(
    ...args: Args<typeof caches.upsertRewriteCacheEntry>
  ) {
    return caches.upsertRewriteCacheEntry(this.deps.db, ...args);
  }

  /**
   * Changes whenever the user saves or removes library content. A ranked
   * search session is only valid for the marker it was created with.
   */
  async getUserLibraryChangeMarker(userId: string): Promise<string> {
    const { data, error } = await this.deps.db
      .from("user_library_versions")
      .select("library_version")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return String(data?.library_version ?? 0);
  }

  getSearchQueryEmbedding(
    ...args: Args<typeof caches.getSearchQueryEmbedding>
  ) {
    return caches.getSearchQueryEmbedding(this.deps.db, ...args);
  }

  upsertSearchQueryEmbedding(
    ...args: Args<typeof caches.upsertSearchQueryEmbedding>
  ) {
    return caches.upsertSearchQueryEmbedding(this.deps.db, ...args);
  }

  async getChatThreadMessages(
    threadId: string,
  ): Promise<Array<ChatMessageEntity & { sequence?: number }>> {
    const pageSize = 1000;
    const messages: Array<ChatMessageEntity & { sequence?: number }> = [];
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this.deps.db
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
    return embeddings.deferPendingSearchChunkEmbeddings(this.deps.db, ...args);
  }

  async hasUserProfile(userId: string): Promise<boolean> {
    const { data, error } = await this.deps.db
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
      const { data, error } = await this.deps.db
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
      const { data, error } = await this.deps.db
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
