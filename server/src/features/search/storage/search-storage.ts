import type { Tables, TablesInsert } from '@app/common/storage/database.types'
import type { CommonJson } from '@app/common/storage/database-client-types'
import type { ChatMessageEntity } from '@app/common/features/page-interactions/types'
import {
    mapHybridSearchRowsToContentEntities,
    mapTagRowToEntity,
    mapSearchReferenceRows,
} from '@app/common/features/page-interactions/storage'
import type { SearchResultProjection } from '@app/common/features/search/utils/stream-search'
import type { SearchIncludeNotesOption } from '@app/common/features/cloud-functions/services/types'
import { fetchWithInFilter } from '@app/common/features/search/in-filter'
import { requireSearchChunkText } from '@app/common/features/search/utils/search-chunk-text'
import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import {
    type createDirectSearchQueries,
    isDirectPgSearchAvailable,
} from './pg-direct'
import type { BackendDatabaseClient } from '../../../types/database'

type SearchRewriteCacheRow = Tables<'search_rewrite_cache'>
export class SearchStorage {
    constructor(
        private readonly db: BackendDatabaseClient,
        readonly directQueries: ReturnType<typeof createDirectSearchQueries>,
    ) {}

    async libraryInvalidationTriggersReady(
        query: (sql: string) => Promise<{ rows: { ready: boolean }[] }>,
    ): Promise<boolean | undefined> {
        // LISTEN also succeeds on a database that has no publishers yet.
        const triggers = await query(`
            SELECT NOT EXISTS (
                SELECT 1 FROM (VALUES
                    ('user_content_entities', 'user_content_entities_bump_library_version_insert'),
                    ('user_content_entities', 'user_content_entities_bump_library_version_update'),
                    ('user_content_entities', 'user_content_entities_bump_library_version_delete'),
                    ('user_content_entity_tags', 'search_tag_invalidation'),
                    ('user_tags', 'search_tag_invalidation'),
                    ('views', 'search_view_access_invalidation'),
                    ('shared_resources', 'search_view_access_invalidation'),
                    ('shared_resource_grants', 'search_view_access_invalidation'),
                    ('view_read_states', 'search_view_access_invalidation')
                ) AS expected(relation, name)
                WHERE NOT EXISTS (
                    SELECT 1 FROM pg_catalog.pg_trigger t
                    WHERE t.tgrelid = to_regclass('public.' || expected.relation)
                      AND t.tgname = expected.name AND t.tgenabled IN ('O', 'A')
                )
            ) AS ready
        `)
        return triggers.rows[0]?.ready
    }

    probeLibraryInvalidationConnection(
        query: (sql: string) => Promise<unknown>,
    ): Promise<unknown> {
        return query('SELECT 1')
    }

    /** The caller's RLS also permits tag definitions shared through a view. */
    async getBrowseTags(visibleTagIds: string[]) {
        return fetchWithInFilter({
            ids: visibleTagIds,
            fetchByIds: async (ids) => {
                const { data, error } = await this.db
                    .from('user_tags')
                    .select(
                        'id,name,user_id,created_at,updated_at,special_type,tag_type,hidden,external_id,avatar_path',
                    )
                    .in('id', ids)
                if (error) throw error
                return data.map(mapTagRowToEntity)
            },
        })
    }

    /** Only pass root IDs returned by the authenticated page read. */
    async getBrowseReferences(
        userId: string,
        pageIds: string[],
        includeNotes: SearchIncludeNotesOption | undefined,
        projection: SearchResultProjection,
    ) {
        const { data, error } = await this.db.rpc(
            'memex_library_browse_references',
            {
                p_user_id: userId,
                p_page_ids: pageIds,
                p_include_notes: includeNotes ?? false,
            },
        )
        if (error) throw error
        const { referencedEntities, referencesByContentEntityId } =
            mapSearchReferenceRows(
                data.map((row) => ({ ...row, entity: { id: row.result_id } })),
                projection,
            )
        const roots = new Set(pageIds)
        return {
            referencedEntities: referencedEntities.filter(
                (entity) => !roots.has(entity.id),
            ),
            referencesByResultId: referencesByContentEntityId,
        }
    }

    async getSavedSocialTargetIds(sourceLibraryId: string): Promise<string[]> {
        const { data, error } = await this.db
            .from('user_content_entity_references')
            .select(
                'target:user_content_entities!user_content_entity_references_target_owned_fk(content_id)',
            )
            .eq('source_library_id', sourceLibraryId)
            .not('social_reference_id', 'is', null)
        if (error) throw error
        return data.map(({ target }) => target.content_id)
    }

    async getSocialBacklinks(
        userId: string,
        targets: Map<string, string>,
        projection?: SearchResultProjection,
    ) {
        const { data, error } = await this.db.rpc(
            'memex_search_social_backlinks',
            {
                p_user_id: userId,
                p_target_ids: [...targets.keys()],
            },
        )
        if (error) throw error
        const mapped = mapSearchReferenceRows(
            data.map((row) => ({ ...row, entity: { id: row.target_id } })),
            projection,
        )
        return {
            referencedEntities: mapped.referencedEntities,
            referencesByContentEntityId: Object.fromEntries(
                Object.entries(mapped.referencesByContentEntityId).map(
                    ([id, refs]) => [targets.get(id) ?? id, refs],
                ),
            ),
        }
    }

    async getRankedPageEntities(
        userId: string,
        ids: string[],
        compact: boolean,
    ) {
        const contentIds = [...new Set(ids.filter(isUuidString))]
        if (!contentIds.length) return []
        const args = {
            p_user_id: userId,
            p_entity_ids: contentIds,
            p_content_types: [],
            p_include_selectors: false,
        }
        const loadRows = async () => {
            if (isDirectPgSearchAvailable()) {
                // Backend and Edge storage both receive the service-role client.
                const load = compact
                    ? this.directQueries
                          .callGetContentEntitiesSearchHydrationDirect
                    : this.directQueries.callGetContentEntitiesDirect
                return load(args, { role: 'service_role' })
            }
            const { data, error } = await this.db.rpc(
                compact
                    ? 'get_content_entities_search_hydration'
                    : 'get_content_entities',
                args,
            )
            if (error) throw error
            return data ?? []
        }
        const [rows, tags] = await Promise.all([
            loadRows(),
            this.db.rpc('get_accessible_content_entity_tags', {
                p_user_id: userId,
                p_content_entity_ids: contentIds,
            }),
        ])
        if (tags.error) throw tags.error
        const byContentId = new Map(
            tags.data?.map((row) => [row.content_entity_id, row]),
        )
        // The shared mapper normalizes web, selector and annotation payloads.
        const { results } = mapHybridSearchRowsToContentEntities(
            rows.map(({ payload }) => ({
                payload,
                fts_score: 0,
                vector_score: 0,
                matched_source_content_id: null,
            })),
        )
        const byId = new Map(
            results.map((entity) => {
                const tag = byContentId.get(entity.id)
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
                ]
            }),
        )
        return ids.flatMap((id) => byId.get(id) ?? [])
    }

    async warmConnection(options?: {
        timeoutMs?: number
        signal?: AbortSignal
    }): Promise<void> {
        const timeoutMs = options?.timeoutMs ?? 2_500
        if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
            throw new Error(
                'Search database warm-up timeout must be a positive integer',
            )
        }
        const controller = new AbortController()
        let timedOut = false
        const onParentAbort = () => controller.abort()
        if (options?.signal) {
            if (options.signal.aborted) {
                controller.abort()
            } else {
                options.signal.addEventListener('abort', onParentAbort, {
                    once: true,
                })
            }
        }
        const timeout = setTimeout(() => {
            timedOut = true
            controller.abort()
        }, timeoutMs)
        try {
            // HEAD with limit(0) on a non-user singleton settings table warms
            // PostgREST DNS/TCP/TLS and DB pooling without touching user data.
            const { error } = await this.db
                .from('qdrant_search_sync_settings')
                .select('id', { head: true })
                .limit(0)
                .abortSignal(controller.signal)
            if (error) {
                if (timedOut) {
                    throw new Error(
                        `Search database warm-up timed out after ${timeoutMs}ms`,
                    )
                }
                throw error
            }
        } catch (error) {
            if (timedOut) {
                throw new Error(
                    `Search database warm-up timed out after ${timeoutMs}ms`,
                )
            }
            throw error
        } finally {
            clearTimeout(timeout)
            options?.signal?.removeEventListener('abort', onParentAbort)
        }
    }

    async getQdrantContentRevision(contentEntityId: string): Promise<number> {
        const { data, error } = await this.db
            .from('qdrant_search_sync_queue')
            .select('revision')
            .eq('content_id', contentEntityId)
            .single()
        if (error) throw error
        return data.revision
    }

    async findQdrantContentRevision(
        contentEntityId: string,
    ): Promise<number | null> {
        const { data, error } = await this.db
            .from('qdrant_search_sync_queue')
            .select('revision')
            .eq('content_id', contentEntityId)
            .maybeSingle()
        if (error) throw error
        return data?.revision ?? null
    }

    async getQdrantContentUserIds(contentEntityId: string): Promise<string[]> {
        const { data, error } = await this.db.rpc(
            'qdrant_search_content_user_ids',
            { p_content_id: contentEntityId },
        )
        if (error) throw error
        return Array.isArray(data)
            ? [
                  ...new Set(
                      data.filter((id): id is string => typeof id === 'string'),
                  ),
              ].sort()
            : []
    }

    async markQdrantSearchContentIndexed(params: {
        contentId: string
        revision: number
    }): Promise<void> {
        const { error } = await this.db.rpc(
            'mark_qdrant_search_content_indexed',
            {
                p_content_id: params.contentId,
                p_revision: params.revision,
            },
        )
        if (error) throw error
    }

    async updateContentEntityMetadata(params: {
        contentEntityId: string
        metadata: CommonJson
    }): Promise<void> {
        const { error } = await this.db
            .from('content_entities')
            .update({ metadata: params.metadata })
            .eq('id', params.contentEntityId)
        if (error) {
            throw error
        }
    }

    async getSearchChunks(params: {
        contentEntityId: string
        searchChunkIds?: string[]
        onlyMissingEmbeddings?: boolean
        onlyPendingEmbeddings?: boolean
        ordinalStart?: number
        ordinalEnd?: number
    }): Promise<
        Array<{
            id: string
            chunk_type: string
            ordinal: number
            text: string
            metadata: CommonJson | null
            embedding_status: string | null
            model_version: string | null
            embedding_updated_at: string | null
        }>
    > {
        const pageSize = 500
        const buildQuery = () => {
            let query = this.db
                .from('content_search_chunks')
                .select(
                    'id, chunk_type, ordinal, text:chunk_text, metadata, embedding_status, model_version, embedding_updated_at',
                )
                .eq('content_entity_id', params.contentEntityId)
            if (params.searchChunkIds) {
                query = query.in('id', params.searchChunkIds)
            }
            if (params.onlyPendingEmbeddings) {
                query = query.eq('embedding_status', 'pending')
            }
            if (params.onlyMissingEmbeddings) {
                query = query.or(
                    'model_version.is.null,embedding_updated_at.is.null',
                )
            }
            if (params.ordinalStart !== undefined) {
                query = query.gte('ordinal', params.ordinalStart)
            }
            if (params.ordinalEnd !== undefined) {
                query = query.lt('ordinal', params.ordinalEnd)
            }
            return query
                .order('ordinal', { ascending: true })
                .order('id', { ascending: true })
        }

        const rows: Array<{
            id: string
            chunk_type: string
            ordinal: number
            text: string
            metadata: CommonJson | null
            embedding_status: string | null
            model_version: string | null
            embedding_updated_at: string | null
        }> = []
        let offset = 0
        for (;;) {
            const { data, error } = await buildQuery().range(
                offset,
                offset + pageSize - 1,
            )
            if (error) {
                throw error
            }
            const page = data ?? []
            rows.push(
                ...page.map((row) => ({
                    ...row,
                    text: requireSearchChunkText(row),
                })),
            )
            if (page.length < pageSize) {
                break
            }
            offset += pageSize
        }
        return rows
    }

    async getSearchChunkReferenceRows(params: {
        contentEntityId: string
        strategyKey: string
        strategyVersion: number
    }) {
        const loadPage = async (offset: number) => {
            const { data, error } = await this.db
                .from('content_search_chunks')
                .select(
                    'id, text:chunk_text, ordinal, metadata, anchors:content_search_chunk_anchors(selector:content_entities!content_search_chunk_anchors_selector_content_entity_id_fkey(id, external_id, metadata))',
                )
                .eq('content_entity_id', params.contentEntityId)
                .eq('strategy_key', params.strategyKey)
                .eq('strategy_version', params.strategyVersion)
                .is('metadata->>manual_selector_content_id', null)
                .eq('anchors.role', 'primary')
                .order('ordinal', { ascending: true })
                .range(offset, offset + 499)
            if (error) throw error
            return data ?? []
        }
        const rows = await loadPage(0)
        let pageLength = rows.length
        while (pageLength === 500) {
            const page = await loadPage(rows.length)
            rows.push(...page)
            pageLength = page.length
        }
        return rows.map((row) => ({
            ...row,
            text: requireSearchChunkText(row),
        }))
    }

    async getPrimarySearchChunkAnchors(searchChunkIds: string[]): Promise<
        Array<{
            search_chunk_id: string
            selector_content_entity_id: string
        }>
    > {
        const { data, error } = await this.db
            .from('content_search_chunk_anchors')
            .select('search_chunk_id, selector_content_entity_id')
            .in('search_chunk_id', searchChunkIds)
            .eq('role', 'primary')
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getContentEntityMetadataByIds(
        contentEntityIds: string[],
    ): Promise<Array<{ id: string; metadata: CommonJson | null }>> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, metadata')
            .in('id', contentEntityIds)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getContentEntityUserId(
        contentEntityId: string,
    ): Promise<string | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('user_id')
            .eq('id', contentEntityId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data?.user_id ?? null
    }

    async deletePdfEmbeddingJobs(entityId: string): Promise<void> {
        const { error } = await this.db
            .from('pdf_embedding_jobs')
            .delete()
            .eq('entity_id', entityId)
        if (error) {
            throw error
        }
    }

    async createPdfEmbeddingJobs(
        rows: Array<{
            entity_id: string
            user_id: string | null
            chunk_index_start: number
            batch_limit: number
            status: 'pending'
            attempts: number
            max_attempts: number
        }>,
    ): Promise<Array<{ id: string }>> {
        const { data, error } = await this.db
            .from('pdf_embedding_jobs')
            .insert(rows)
            .select('id')
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getPdfEmbeddingJob(jobId: string): Promise<{
        id: string
        entity_id: string
        user_id: string | null
        chunk_index_start: number
        batch_limit: number
        status: string
        attempts: number
        max_attempts: number
    } | null> {
        const { data, error } = await this.db
            .from('pdf_embedding_jobs')
            .select(
                'id, entity_id, user_id, chunk_index_start, batch_limit, status, attempts, max_attempts',
            )
            .eq('id', jobId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async updatePdfEmbeddingJob(params: {
        jobId: string
        patch: {
            status?: string
            attempts?: number
            started_at?: string | null
            finished_at?: string | null
            last_error?: string | null
            next_retry_at?: string | null
        }
    }): Promise<void> {
        const { error } = await this.db
            .from('pdf_embedding_jobs')
            .update(params.patch)
            .eq('id', params.jobId)
        if (error) {
            throw error
        }
    }

    async getContentEntityIdentity(contentEntityId: string): Promise<{
        id: string
        type: string
        user_id: string | null
    } | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, user_id')
            .eq('id', contentEntityId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async findContentEntityByTypeAndExternalId(params: {
        type: Tables<'content_entities'>['type']
        externalId: string
    }): Promise<{
        id: string
        metadata: CommonJson | null
        lifecycle_status: string | null
    } | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, metadata, lifecycle_status')
            .eq('type', params.type)
            .eq('external_id', params.externalId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async getPdfDocumentPages(contentEntityId: string): Promise<
        Array<{
            page_number: number
            text: string | null
        }>
    > {
        const pageSize = 1000
        const pages: Array<
            Pick<Tables<'pdf_document_pages'>, 'page_number' | 'text'>
        > = []
        for (let from = 0; ; from += pageSize) {
            const { data, error } = await this.db
                .from('pdf_document_pages')
                .select('page_number, text')
                .eq('content_entity_id', contentEntityId)
                .order('page_number', { ascending: true })
                .range(from, from + pageSize - 1)
            if (error) throw error
            const rows = data ?? []
            pages.push(...rows)
            if (rows.length < pageSize) break
        }
        return pages
    }

    async countPdfDocumentPages(contentEntityId: string): Promise<number> {
        const { count, error } = await this.db
            .from('pdf_document_pages')
            .select('id', { count: 'exact', head: true })
            .eq('content_entity_id', contentEntityId)
        if (error) {
            throw error
        }
        return count ?? 0
    }

    async enqueueNamedEntityIndexingJob(params: {
        entityId: string
        userId: string
        indexingGenerationId: string
        maxAttempts: number
    }): Promise<void> {
        const { error } = await this.db.rpc(
            'enqueue_named_entity_indexing_job',
            {
                p_entity_id: params.entityId,
                p_user_id: params.userId,
                p_indexing_generation_id: params.indexingGenerationId,
                p_max_attempts: params.maxAttempts,
            },
        )
        if (error) {
            throw error
        }
    }

    async getRelationshipTargets(
        sourceId: string,
        relationshipType?: 'reference',
    ): Promise<string[]> {
        let query = this.db
            .from('content_entities_relationships')
            .select('target_id')
            .eq('source_id', sourceId)
        if (relationshipType) {
            query = query.eq('relationship_type', relationshipType)
        }
        const { data, error } = await query
        if (error) {
            throw error
        }
        return (data ?? []).flatMap((row) =>
            typeof row.target_id === 'string' ? [row.target_id] : [],
        )
    }

    async getRelationshipSources(targetId: string): Promise<string[]> {
        const { data, error } = await this.db
            .from('content_entities_relationships')
            .select('source_id')
            .eq('target_id', targetId)
        if (error) {
            throw error
        }
        return (data ?? []).flatMap((row) =>
            typeof row.source_id === 'string' ? [row.source_id] : [],
        )
    }

    async getRelationshipSourcesForTargets(
        targetIds: string[],
    ): Promise<Array<{ source_id: string | null; target_id: string }>> {
        const { data, error } = await this.db
            .from('content_entities_relationships')
            .select('source_id, target_id')
            .in('target_id', targetIds)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getRelationshipsInvolvingContentEntity(
        contentEntityId: string,
    ): Promise<Array<{ source_id: string; target_id: string }>> {
        const { data, error } = await this.db
            .from('content_entities_relationships')
            .select('source_id, target_id')
            .or(
                `source_id.eq.${contentEntityId},target_id.eq.${contentEntityId}`,
            )
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getContentEntitiesForSourceContext(
        contentEntityIds: string[],
    ): Promise<
        Array<{
            id: string
            type: string
            metadata: CommonJson | null
            external_id: string | null
        }>
    > {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, metadata, external_id')
            .in('id', contentEntityIds)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getContentEntitiesForAnnotation(
        contentEntityIds: string[],
    ): Promise<
        Array<{ id: string; type: string; metadata: CommonJson | null }>
    > {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, metadata')
            .in('id', contentEntityIds)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getSelectorRows(
        selectorIds: string[],
    ): Promise<Array<{ id: string; metadata: CommonJson | null }>> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, metadata')
            .in('id', selectorIds)
            .eq('type', 'selector')
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getSelectorMetadataRows(
        selectorIds: string[],
    ): Promise<Array<{ metadata: CommonJson | null }>> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('metadata')
            .eq('type', 'selector')
            .in('id', selectorIds)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getExistingContentEntityIds(
        contentEntityIds: string[],
    ): Promise<string[]> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id')
            .in('id', contentEntityIds)
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => row.id)
    }

    async getContentEntityId(contentEntityId: string): Promise<string | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id')
            .eq('id', contentEntityId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data?.id ?? null
    }

    async getFirstRelationshipTarget(sourceId: string): Promise<string | null> {
        const { data, error } = await this.db
            .from('content_entities_relationships')
            .select('target_id')
            .eq('source_id', sourceId)
            .limit(1)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data?.target_id ?? null
    }

    async getContentEntityTypeAndMetadata(
        contentEntityId: string,
    ): Promise<{ type: string; metadata: CommonJson | null } | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('type, metadata')
            .eq('id', contentEntityId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async clearSearchChunkEmbeddingsForEntityIds(
        contentEntityIds: string[],
    ): Promise<void> {
        const { error } = await this.db
            .from('content_search_chunks')
            .update({
                model_version: null,
                embedding_updated_at: null,
            })
            .in('content_entity_id', contentEntityIds)
        if (error) {
            throw error
        }
    }

    async clearSearchChunkEmbeddingsForChunkIds(
        searchChunkIds: string[],
    ): Promise<void> {
        const { error } = await this.db
            .from('content_search_chunks')
            .update({
                model_version: null,
                embedding_updated_at: null,
            })
            .in('id', searchChunkIds)
        if (error) {
            throw error
        }
    }

    async getSearchChunkIdsForEntityIds(
        contentEntityIds: string[],
    ): Promise<string[]> {
        if (contentEntityIds.length === 0) return []
        const { data, error } = await this.db
            .from('content_search_chunks')
            .select('id')
            .in('content_entity_id', contentEntityIds)
        if (error) throw error
        return (data ?? []).map((row) => row.id)
    }

    async updateSearchChunkEmbedding(params: {
        searchChunkId: string
        modelVersion: string
        sourceText: string
    }): Promise<boolean> {
        const { data, error } = await this.db.rpc(
            'store_search_chunk_embedding',
            {
                p_chunk_id: params.searchChunkId,
                p_model_version: params.modelVersion,
                p_source_text: params.sourceText,
            },
        )
        if (error) {
            throw error
        }
        return data === true
    }

    async writeMissingSearchChunkEmbedding(params: {
        searchChunkId: string
        contentEntityId: string
        embedding: string
        modelVersion: string
        updatedAt: string
        sourceText?: string
    }): Promise<boolean> {
        const { data, error } = await this.db.rpc(
            'write_missing_search_chunk_embedding',
            {
                p_search_chunk_id: params.searchChunkId,
                p_content_entity_id: params.contentEntityId,
                p_embedding: params.embedding,
                p_model_version: params.modelVersion,
                p_updated_at: params.updatedAt,
                p_source_text: params.sourceText,
            },
        )
        if (error) {
            throw error
        }
        return data === true
    }

    async failSearchChunkEmbeddings(params: {
        chunkIds: string[]
        errorMessage: string
    }): Promise<void> {
        const chunkIds = [...new Set(params.chunkIds)].filter(Boolean)
        if (chunkIds.length === 0) return
        const { error } = await this.db.rpc('fail_search_chunk_embeddings', {
            p_chunk_ids: chunkIds,
            p_error: params.errorMessage,
        })
        if (error) {
            throw error
        }
    }

    async skipSearchChunkEmbeddings(params: {
        chunkIds: string[]
        reason: string
    }): Promise<void> {
        const chunkIds = [...new Set(params.chunkIds)].filter(Boolean)
        if (chunkIds.length === 0) return
        const { error } = await this.db.rpc('skip_search_chunk_embeddings', {
            p_chunk_ids: chunkIds,
            p_reason: params.reason,
        })
        if (error) {
            throw error
        }
    }

    async getSearchChunkIdsMissingEmbeddings(
        searchChunkIds: string[],
    ): Promise<string[]> {
        if (searchChunkIds.length === 0) return []
        const { data, error } = await this.db
            .from('content_search_chunks')
            .select('id')
            .in('id', searchChunkIds)
            .is('model_version', null)
        if (error) throw error
        return (data ?? []).map((row) => row.id)
    }

    async getRecentSearchChunkEmbeddingRows(
        contentEntityIds: string[],
    ): Promise<
        Array<{
            content_entity_id: string
            embedding_updated_at: string | null
        }>
    > {
        const { data, error } = await this.db
            .from('content_search_chunks')
            .select('content_entity_id, embedding_updated_at')
            .in('content_entity_id', contentEntityIds)
            .not('model_version', 'is', null)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getIndexingContentEntity(contentEntityId: string): Promise<{
        id: string
        type: string
        metadata: CommonJson | null
        lifecycle_status: string | null
        user_id: string | null
        external_id: string | null
    } | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select(
                'id, type, metadata, lifecycle_status, user_id, external_id',
            )
            .eq('id', contentEntityId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async getContentEmbeddingQueueSummary(params: { entityId: string }) {
        const { data, error } = await this.db.rpc(
            'get_content_embedding_queue_summary',
            {
                p_entity_id: params.entityId,
            },
        )
        if (error) throw error
        const summary = data?.[0]
        if (!summary)
            throw new Error('Embedding queue summary was not returned')
        return summary
    }

    async listUnfinishedContentIndexingRequests(params: {
        updatedSince: string
        excludedSource: string
        excludedSourcePattern: string
    }): Promise<
        Array<{
            id: string
            content_entity_id: string
            content_type: string | null
            user_id: string | null
            created_at: string
        }>
    > {
        const pageSize = 500
        const byId = new Map<
            string,
            {
                id: string
                content_entity_id: string
                content_type: string | null
                user_id: string | null
                created_at: string
            }
        >()

        const loadAll = async (
            mode: 'indexing_running' | 'indexing_pending_after_enrichment',
        ) => {
            let offset = 0
            for (;;) {
                let query = this.db
                    .from('content_processing_requests')
                    .select(
                        'id, content_entity_id, content_type, user_id, created_at',
                    )
                    .eq('overall_status', 'running')
                    .gte('updated_at', params.updatedSince)
                    .neq('source', params.excludedSource)
                    .not('source', 'like', params.excludedSourcePattern)
                    .not('content_entity_id', 'is', null)
                if (mode === 'indexing_running') {
                    query = query.eq('indexing_status', 'running')
                } else {
                    query = query
                        .eq('fetch_status', 'completed')
                        .in('enrichment_status', ['completed', 'skipped'])
                        .eq('indexing_status', 'pending')
                }
                const { data, error } = await query
                    .order('created_at', { ascending: true })
                    .order('id', { ascending: true })
                    .range(offset, offset + pageSize - 1)
                if (error) throw error
                const page = data ?? []
                for (const row of page) {
                    if (
                        typeof row.content_entity_id === 'string' &&
                        !byId.has(row.id)
                    ) {
                        byId.set(row.id, {
                            id: row.id,
                            content_entity_id: row.content_entity_id,
                            content_type: row.content_type,
                            user_id: row.user_id,
                            created_at: row.created_at,
                        })
                    }
                }
                if (page.length < pageSize) break
                offset += pageSize
            }
        }

        await Promise.all([
            loadAll('indexing_running'),
            loadAll('indexing_pending_after_enrichment'),
        ])

        return [...byId.values()].sort(
            (a, b) =>
                a.created_at.localeCompare(b.created_at) ||
                a.id.localeCompare(b.id),
        )
    }

    async listRunningContentIndexingEntityIds(
        entityIds: string[],
    ): Promise<Set<string>> {
        const running = new Set<string>()
        const batchSize = 200
        for (let index = 0; index < entityIds.length; index += batchSize) {
            const { data, error } = await this.db
                .from('content_processing_requests')
                .select('content_entity_id')
                .eq('overall_status', 'running')
                .in('indexing_status', ['running', 'pending'])
                .in(
                    'content_entity_id',
                    entityIds.slice(index, index + batchSize),
                )
            if (error) throw error
            for (const row of data ?? []) {
                if (typeof row.content_entity_id === 'string') {
                    running.add(row.content_entity_id)
                }
            }
        }
        return running
    }

    async listEntitiesWithPendingSearchChunkEmbeddings(): Promise<
        Array<{ entityId: string; userId: string | null }>
    > {
        const pageSize = 500
        const userIdByEntityId = new Map<string, string | null>()
        let offset = 0
        for (;;) {
            const { data, error } = await this.db
                .from('content_search_chunks')
                .select('content_entity_id, embedding_user_id')
                .eq('embedding_status', 'pending')
                .or('model_version.is.null,embedding_updated_at.is.null')
                .order('content_entity_id', { ascending: true })
                .order('id', { ascending: true })
                .range(offset, offset + pageSize - 1)
            if (error) throw error
            const page = data ?? []
            for (const row of page) {
                if (!userIdByEntityId.has(row.content_entity_id)) {
                    userIdByEntityId.set(
                        row.content_entity_id,
                        row.embedding_user_id ?? null,
                    )
                }
            }
            if (page.length < pageSize) break
            offset += pageSize
        }
        return [...userIdByEntityId.entries()].map(([entityId, userId]) => ({
            entityId,
            userId,
        }))
    }

    async getSearchChunkIdsForSelector(selectorId: string): Promise<string[]> {
        const { data, error } = await this.db
            .from('content_search_chunk_anchors')
            .select('search_chunk_id')
            .eq('selector_content_entity_id', selectorId)
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => row.search_chunk_id)
    }

    async getSearchChunkMetadataByIds(
        searchChunkIds: string[],
    ): Promise<Array<{ id: string; metadata: CommonJson | null }>> {
        const { data, error } = await this.db
            .from('content_search_chunks')
            .select('id, metadata')
            .in('id', searchChunkIds)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async getSearchChunkTexts(
        searchChunkIds: string[],
    ): Promise<Array<{ id: string; text: string }>> {
        if (searchChunkIds.length === 0) return []
        const { data, error } = await this.db
            .from('content_search_chunks')
            .select('id, text:chunk_text')
            .in('id', searchChunkIds)
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => ({
            id: row.id,
            text: requireSearchChunkText(row),
        }))
    }

    async deleteSearchChunks(searchChunkIds: string[]): Promise<void> {
        const { error } = await this.db
            .from('content_search_chunks')
            .delete()
            .in('id', searchChunkIds)
        if (error) {
            throw error
        }
    }

    async upsertManualSelectorSearchChunk(params: {
        searchChunk: TablesInsert<'content_search_chunks'>
        anchor: TablesInsert<'content_search_chunk_anchors'>
    }): Promise<void> {
        const { error: chunkError } = await this.db
            .from('content_search_chunks')
            .upsert(params.searchChunk, { onConflict: 'id' })
        if (chunkError) {
            throw chunkError
        }

        const { error: anchorError } = await this.db
            .from('content_search_chunk_anchors')
            .upsert(params.anchor, {
                onConflict: 'search_chunk_id,selector_content_entity_id',
            })
        if (anchorError) {
            throw anchorError
        }
    }

    async persistContentIndexChunkBatch(params: {
        parentContentEntityId: string
        userId?: string | null
        selectorRows: CommonJson
        relationshipRows: CommonJson
        searchChunkRows: CommonJson
        anchorRows: CommonJson
        embeddingJobs: CommonJson
    }): Promise<void> {
        const { error } = await this.db.rpc(
            'persist_content_index_chunk_batch',
            {
                p_parent_content_entity_id: params.parentContentEntityId,
                // The SQL function accepts null for work without a user; the
                // generated argument types cannot express a nullable argument.
                p_user_id: (params.userId ?? null) as string,
                p_selector_rows: params.selectorRows,
                p_relationship_rows: params.relationshipRows,
                p_search_chunk_rows: params.searchChunkRows,
                p_anchor_rows: params.anchorRows,
                p_embedding_jobs: params.embeddingJobs,
                // Chunk readers read the whole text through chunk_text, so a
                // chunk may be stored as its context alone.
                p_store_context_only: true,
            },
        )
        if (error) {
            throw error
        }
    }

    async cleanupStaleContentIndexRows(params: {
        parentContentEntityId: string
        keepSearchChunkIds: string[]
        keepSelectorContentIds: string[]
        pruneStaleSelectorRows: boolean
    }): Promise<void> {
        const { error } = await this.db.rpc(
            'cleanup_stale_content_index_rows',
            {
                p_parent_content_entity_id: params.parentContentEntityId,
                p_keep_search_chunk_ids: params.keepSearchChunkIds,
                p_keep_selector_content_ids: params.keepSelectorContentIds,
                p_prune_stale_selector_rows: params.pruneStaleSelectorRows,
            },
        )
        if (error) {
            throw error
        }
    }

    async hasPriorContentIndexRows(params: {
        parentContentEntityId: string
        pruneStaleSelectorRows: boolean
    }): Promise<boolean> {
        const { data, error } = await this.db.rpc(
            'has_prior_content_index_rows',
            {
                p_parent_content_entity_id: params.parentContentEntityId,
                p_prune_stale_selector_rows: params.pruneStaleSelectorRows,
            },
        )
        if (error) throw error
        return data === true
    }

    async getValidRewriteCacheEntry(params: {
        userId: string
        cacheKey: string
        nowIso: string
    }): Promise<Pick<
        SearchRewriteCacheRow,
        'rewrite_result' | 'expires_at'
    > | null> {
        const { data, error } = await this.db
            .from('search_rewrite_cache')
            .select('rewrite_result, expires_at')
            .eq('user_id', params.userId)
            .eq('cache_key', params.cacheKey)
            .gt('expires_at', params.nowIso)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async upsertRewriteCacheEntry(params: {
        userId: string
        cacheKey: string
        normalizedQuery: string
        searchMode: string
        plannerContext: CommonJson
        pipelineFingerprint: string
        rewriteResult: CommonJson
        expiresAt: string
        nowIso: string
    }): Promise<void> {
        const entry: TablesInsert<'search_rewrite_cache'> = {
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
        }
        const { error } = await this.db
            .from('search_rewrite_cache')
            .upsert(entry, { onConflict: 'user_id,cache_key' })

        if (error) {
            throw error
        }
    }

    /**
     * Changes whenever the user saves or removes library content. A ranked
     * search session is only valid for the marker it was created with.
     */
    async getUserLibraryChangeMarker(userId: string): Promise<string> {
        const { data, error } = await this.db
            .from('user_library_versions')
            .select('library_version')
            .eq('user_id', userId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return String(data?.library_version ?? 0)
    }

    /**
     * Returns the cached query embedding for a user, model, and normalized
     * query hash using the primary key index on search_query_embeddings.
     */
    async getSearchQueryEmbedding(params: {
        userId: string
        model: string
        queryHash: string
        nowIso: string
    }): Promise<number[] | undefined> {
        const { data, error } = await this.db
            .from('search_query_embeddings')
            .select('embedding')
            .eq('user_id', params.userId)
            .eq('model', params.model)
            .eq('query_hash', params.queryHash)
            .gt('expires_at', params.nowIso)
            .maybeSingle()

        if (error) {
            throw error
        }

        const embedding = data?.embedding
        return Array.isArray(embedding) &&
            embedding.every((value) => typeof value === 'number')
            ? embedding
            : undefined
    }

    async upsertSearchQueryEmbedding(params: {
        userId: string
        model: string
        queryHash: string
        embedding: number[]
        expiresAt: string
        nowIso: string
    }): Promise<void> {
        const entry: TablesInsert<'search_query_embeddings'> = {
            user_id: params.userId,
            model: params.model,
            query_hash: params.queryHash,
            embedding: params.embedding,
            last_used_at: params.nowIso,
            expires_at: params.expiresAt,
        }
        const { error } = await this.db
            .from('search_query_embeddings')
            .upsert(entry, { onConflict: 'user_id,model,query_hash' })

        if (error) {
            throw error
        }
    }

    async getChatThreadMessages(
        threadId: string,
    ): Promise<Array<ChatMessageEntity & { sequence?: number }>> {
        const pageSize = 1000
        const messages: Array<ChatMessageEntity & { sequence?: number }> = []
        for (let from = 0; ; from += pageSize) {
            const { data, error } = await this.db
                .from('chat_thread_messages')
                .select(
                    'id, sequence, role, type, created_at, thread_id, resource_id, content',
                )
                .eq('thread_id', threadId)
                .eq('is_draft', false)
                .order('sequence', { ascending: true })
                .range(from, from + pageSize - 1)
            if (error) throw error
            const rows = data ?? []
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
                            sequence?: number
                        },
                ),
            )
            if (rows.length < pageSize) break
        }
        return messages
    }

    async deferPendingSearchChunkEmbeddings(params: {
        contentEntityId: string
        searchChunkIds: string[]
        nextRetryAt: string
    }): Promise<void> {
        if (params.searchChunkIds.length === 0) {
            return
        }

        const { error } = await this.db
            .from('content_search_chunks')
            .update({ embedding_next_retry_at: params.nextRetryAt })
            .eq('content_entity_id', params.contentEntityId)
            .in('id', params.searchChunkIds)
            .eq('embedding_status', 'pending')

        if (error) {
            throw error
        }
    }

    async hasUserProfile(userId: string): Promise<boolean> {
        const { data, error } = await this.db
            .from('user_profiles')
            .select('id')
            .eq('id', userId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return Boolean(data?.id)
    }

    async listUserSearchIndexTargets(userId: string): Promise<{
        ownedContentIds: string[]
        libraryContentIds: string[]
    }> {
        const pageSize = 1000
        const ownedIds = new Set<string>()
        for (let from = 0; ; from += pageSize) {
            const { data, error } = await this.db
                .from('content_entities')
                .select('id')
                .eq('user_id', userId)
                .order('id', { ascending: true })
                .range(from, from + pageSize - 1)
            if (error) throw error
            const rows = data ?? []
            for (const row of rows) {
                if (typeof row.id === 'string' && row.id.length > 0) {
                    ownedIds.add(row.id)
                }
            }
            if (rows.length < pageSize) break
        }

        const libraryIds = new Set<string>()
        for (let from = 0; ; from += pageSize) {
            const { data, error } = await this.db
                .from('user_content_entities')
                .select('content_id')
                .eq('user_id', userId)
                .order('id', { ascending: true })
                .range(from, from + pageSize - 1)
            if (error) throw error
            const rows = data ?? []
            for (const row of rows) {
                if (
                    typeof row.content_id === 'string' &&
                    row.content_id.length > 0
                ) {
                    libraryIds.add(row.content_id)
                }
            }
            if (rows.length < pageSize) break
        }

        return {
            ownedContentIds: [...ownedIds],
            libraryContentIds: [...libraryIds],
        }
    }
}
