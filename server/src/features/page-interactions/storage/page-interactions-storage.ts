import {
    PageInteractionsStorage as CommonPageInteractionsStorage,
    type SearchRetrievalExecutor,
} from '@app/common/features/page-interactions/storage'
import type {
    LinkedInContentEntity,
    PdfContentEntity,
    TweetContentEntity,
} from '@app/common/features/page-interactions/types'
import { toMetadataObject } from '../utils/to-metadata-object'
import type { CommonStorageModuleDeps } from '@app/common/storage/types'
import type { Database, Json } from '@app/common/storage/database.types'
import { hasInlineContentBodies } from '@app/common/features/content-bodies/utils'
import { requireSearchChunkText } from '@app/common/features/search/utils/search-chunk-text'
import type { BackendDatabaseClient } from '../../../types/database'
import type { ContentBodyStorage } from '../../content-bodies/storage'

type ContentEntityRow = Database['public']['Tables']['content_entities']['Row']
type ContentEntityInsert =
    Database['public']['Tables']['content_entities']['Insert']
type ContentProcessingRequestRow =
    Database['public']['Tables']['content_processing_requests']['Row']
type PdfIngestionJobRow =
    Database['public']['Tables']['pdf_ingestion_jobs']['Row']
type PdfIngestionJobInsert =
    Database['public']['Tables']['pdf_ingestion_jobs']['Insert']
type FailedUrlInboxInsert =
    Database['public']['Tables']['user_failed_url_inbox']['Insert']

export type ContentEntityLookupRow = Pick<
    ContentEntityRow,
    'id' | 'type' | 'user_id' | 'external_id'
>

export type StoredContentEntityRow = Pick<
    ContentEntityRow,
    | 'id'
    | 'type'
    | 'external_id'
    | 'user_id'
    | 'metadata'
    | 'lifecycle_status'
    | 'created_at'
    | 'updated_at'
>

export type QueuedContentProcessingRequestRow = Pick<
    ContentProcessingRequestRow,
    'id' | 'parent_request_id' | 'user_id' | 'original_payload'
>

export type MediaTranscriptionRequestStorageRow = Pick<
    ContentProcessingRequestRow,
    | 'id'
    | 'source'
    | 'original_payload'
    | 'overall_status'
    | 'enrichment_status'
    | 'fetch_attempts'
    | 'created_at'
>

type MetadataRecord = Record<string, unknown>
type StoredEntityWithStatus<T> = T & { status?: string }
type StoredQuotedEntity<T> = StoredEntityWithStatus<T> & {
    external_id: ContentEntityRow['external_id']
}

function isMetadataRecord(value: unknown): value is MetadataRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Every write of `content_entities.metadata` from the server moves stored
// page HTML, full text and media transcripts to object storage first, so
// metadata only ever holds their references (see content-bodies/types).
export class PageInteractionsStorage extends CommonPageInteractionsStorage {
    constructor(
        private readonly db: BackendDatabaseClient,
        getServerTimestamp: () => number,
        private readonly contentBodies: ContentBodyStorage,
        searchRetrievalExecutor?: SearchRetrievalExecutor,
    ) {
        super(
            {
                storage: db,
                getServerTimestamp,
            } as CommonStorageModuleDeps,
            searchRetrievalExecutor,
        )
        // `updateContentEntity` is an instance property of the common
        // storage, so it is wrapped here instead of overridden.
        const updateContentEntityRecord = this.updateContentEntity
        this.updateContentEntity = async (params) =>
            updateContentEntityRecord({
                ...params,
                data: await this.offloadContentBodies(
                    params.contentEntityId,
                    params.data,
                ),
            })
    }

    private async offloadContentBodies<T extends MetadataRecord>(
        contentEntityId: string | null | undefined,
        metadata: T,
    ): Promise<T> {
        // An absent transcript key is not a request to clear the stored one.
        const withoutUndefinedTranscripts = Array.isArray(metadata.media)
            ? {
                  ...metadata,
                  media: metadata.media.map((entry: unknown) => {
                      if (
                          !isMetadataRecord(entry) ||
                          !('transcript' in entry) ||
                          entry.transcript !== undefined
                      ) {
                          return entry
                      }
                      const { transcript: _transcript, ...rest } = entry
                      return rest
                  }),
              }
            : metadata
        if (!hasInlineContentBodies(withoutUndefinedTranscripts)) {
            return withoutUndefinedTranscripts
        }
        if (!contentEntityId) {
            throw new Error(
                'Content bodies can only be stored for a content entity with a known id',
            )
        }
        return this.contentBodies.offloadMetadataBodies(
            contentEntityId,
            withoutUndefinedTranscripts,
        )
    }

    override async createContentEntity(
        params: Parameters<
            CommonPageInteractionsStorage['createContentEntity']
        >[0],
    ) {
        return super.createContentEntity({
            ...params,
            metadata: params.metadata
                ? await this.offloadContentBodies(params.id, params.metadata)
                : params.metadata,
        })
    }

    override async updateContentEntityMetadataRecord(
        params: Parameters<
            CommonPageInteractionsStorage['updateContentEntityMetadataRecord']
        >[0],
    ): Promise<void> {
        return super.updateContentEntityMetadataRecord({
            ...params,
            metadata: await this.offloadContentBodies(
                params.contentEntityId,
                params.metadata,
            ),
        })
    }

    override async updateContentEntityMetadataPatch(params: {
        contentEntityId: string
        patch: MetadataRecord
    }): Promise<void> {
        return super.updateContentEntityMetadataPatch({
            ...params,
            patch: await this.offloadContentBodies(
                params.contentEntityId,
                params.patch,
            ),
        })
    }

    override async patchContentEntityMediaEntry(params: {
        contentEntityId: string
        mediaIndex: number
        patch: MetadataRecord
    }): Promise<void> {
        const { media } = await this.offloadContentBodies(
            params.contentEntityId,
            { media: [params.patch] },
        )
        const patch = media[0] as MetadataRecord
        // The entry patch is merged into the stored entry, so a cleared
        // transcript has to clear the stored reference explicitly.
        if (
            params.patch.transcript !== undefined &&
            !('transcript_ref' in patch)
        ) {
            patch.transcript_ref = null
        }
        return super.patchContentEntityMediaEntry({ ...params, patch })
    }

    async assignContentOwnerIfUnownedOrMatching(params: {
        contentEntityId: string
        contentType: ContentEntityRow['type']
        publicWebScope: string
        userId: string
    }): Promise<boolean> {
        const { data, error } = await this.db
            .from('content_entities')
            .update({ user_id: params.userId })
            .eq('id', params.contentEntityId)
            .eq('type', params.contentType)
            .eq('metadata->>public_web_scope', params.publicWebScope)
            .or(`user_id.is.null,user_id.eq.${params.userId}`)
            .select('id')
            .maybeSingle()
        if (error) throw error
        return Boolean(data)
    }

    async getContentEntityLifecycleStatus(
        contentEntityId: string,
    ): Promise<string | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('lifecycle_status')
            .eq('id', contentEntityId)
            .maybeSingle()

        if (error) throw error
        return data?.lifecycle_status ?? null
    }

    async getContentEntityIdentity(
        contentEntityId: string,
    ): Promise<Pick<ContentEntityRow, 'id' | 'type'> | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type')
            .eq('id', contentEntityId)
            .maybeSingle()

        if (error) throw error
        return data
    }

    async contentEntityExists(contentEntityId: string): Promise<boolean> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id')
            .eq('id', contentEntityId)
            .maybeSingle()

        if (error) throw error
        return Boolean(data?.id)
    }

    async listContentEntityLookupRows(
        contentEntityIds: string[],
    ): Promise<ContentEntityLookupRow[]> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, user_id, external_id')
            .in('id', contentEntityIds)

        if (error) throw error
        return data ?? []
    }

    async getStoredContentEntity(params: {
        contentEntityId?: string
        type?: ContentEntityRow['type']
        externalId?: string
    }): Promise<StoredContentEntityRow | null> {
        let query = this.db
            .from('content_entities')
            .select(
                'id, type, external_id, user_id, metadata, lifecycle_status, created_at, updated_at',
            )

        if (params.contentEntityId) {
            query = query.eq('id', params.contentEntityId)
        }
        if (params.type) query = query.eq('type', params.type)
        if (params.externalId) {
            query = query.eq('external_id', params.externalId)
        }

        const { data, error } = await query.maybeSingle()
        if (error) throw error
        return data
    }

    async loadPdfContentEntity(
        contentEntityId: string,
    ): Promise<StoredEntityWithStatus<PdfContentEntity> | null> {
        const data = await this.getStoredContentEntity({
            contentEntityId,
            type: 'pdf',
        })
        if (!data) return null

        const metadata = toMetadataObject(data.metadata) as Omit<
            PdfContentEntity,
            | 'id'
            | 'type'
            | 'external_id'
            | 'user_id'
            | 'created_at'
            | 'updated_at'
        >
        return {
            ...metadata,
            status: data.lifecycle_status ?? undefined,
            id: data.id,
            type: 'pdf',
            external_id: data.external_id ?? undefined,
            user_id: data.user_id ?? undefined,
            created_at: Date.parse(data.created_at),
            updated_at: Date.parse(data.updated_at),
        }
    }

    async loadSharedTwitterContentEntity(
        externalId: string,
    ): Promise<StoredEntityWithStatus<TweetContentEntity> | null> {
        const data = await this.getStoredContentEntity({
            externalId,
            type: 'twitter',
        })
        if (!data?.id) return null

        const metadata = toMetadataObject(data.metadata) as Omit<
            TweetContentEntity,
            'id' | 'type'
        >
        return {
            ...metadata,
            status: data.lifecycle_status ?? undefined,
            id: data.id,
            type: 'twitter',
        }
    }

    async loadStoredQuotedLinkedInPost(
        contentEntityId?: string,
    ): Promise<StoredQuotedEntity<LinkedInContentEntity> | null> {
        const id = contentEntityId?.trim()
        if (!id) return null

        const data = await this.getStoredContentEntity({
            contentEntityId: id,
            type: 'linkedin',
        })
        if (!data?.id) return null

        const metadata = toMetadataObject(data.metadata) as Omit<
            LinkedInContentEntity,
            'id' | 'type' | 'external_id'
        >
        return {
            ...metadata,
            status: data.lifecycle_status ?? undefined,
            id: data.id,
            external_id: data.external_id,
            type: 'linkedin',
        }
    }

    async loadStoredQuotedTweet(
        contentEntityId?: string,
    ): Promise<StoredQuotedEntity<TweetContentEntity> | null> {
        const id = contentEntityId?.trim()
        if (!id) return null

        const data = await this.getStoredContentEntity({
            contentEntityId: id,
            type: 'twitter',
        })
        if (!data?.id) return null

        const metadata = toMetadataObject(data.metadata) as Omit<
            TweetContentEntity,
            'id' | 'type' | 'external_id'
        >
        return {
            ...metadata,
            status: data.lifecycle_status ?? undefined,
            id: data.id,
            external_id: data.external_id,
            type: 'twitter',
        }
    }

    async upsertContentEntity(params: {
        row: ContentEntityInsert
        ignoreDuplicates?: boolean
    }): Promise<void> {
        const row = isMetadataRecord(params.row.metadata)
            ? {
                  ...params.row,
                  metadata: (await this.offloadContentBodies(
                      params.row.id,
                      params.row.metadata,
                  )) as Json,
              }
            : params.row
        const { error } = await this.db.from('content_entities').upsert(row, {
            onConflict: 'id',
            ...(params.ignoreDuplicates ? { ignoreDuplicates: true } : {}),
        })

        if (error) throw error
    }

    async findUserLibraryEntry(params: {
        userId: string
        contentEntityId: string
    }): Promise<{ id: string; content_id: string } | null> {
        const { data, error } = await this.db
            .from('user_content_entities')
            .select('id, content_id')
            .eq('user_id', params.userId)
            .eq('content_id', params.contentEntityId)
            .maybeSingle()

        if (error) throw error
        return data
    }

    async listCanonicalSearchChunks(
        contentEntityId: string,
    ): Promise<Array<{ chunk_type: string; text: string }>> {
        const { data, error } = await this.db
            .from('content_search_chunks')
            .select('chunk_type, text:chunk_text')
            .eq('content_entity_id', contentEntityId)
            .eq('strategy_key', 'canonical-chunks')
            .eq('strategy_version', 1)

        if (error) throw error
        return (data ?? []).map((row) => ({
            chunk_type: row.chunk_type,
            text: requireSearchChunkText(row),
        }))
    }

    async hasActiveLibraryAutoTaggingRule(userId: string): Promise<boolean> {
        const { data, error } = await this.db
            .from('user_auto_tagging_rules')
            .select('id')
            .eq('user_id', userId)
            .eq('enabled', true)
            .limit(1)

        if (error) throw error
        return (data?.length ?? 0) > 0
    }

    async listBulkImportChildStatuses(
        parentRequestId: string,
        source: string,
    ): Promise<
        Array<
            Pick<ContentProcessingRequestRow, 'fetch_status' | 'overall_status'>
        >
    > {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .select('fetch_status,overall_status')
            .eq('parent_request_id', parentRequestId)
            .eq('source', source)

        if (error) throw error
        return data ?? []
    }

    async listClaimableBulkImportItems(params: {
        sources: string[]
        limit: number
        parentRequestId?: string
        staleCutoff: string
    }): Promise<QueuedContentProcessingRequestRow[]> {
        const buildQuery = (status: 'queued' | 'running', limit: number) => {
            let query = this.db
                .from('content_processing_requests')
                .select('id,parent_request_id,user_id,original_payload')
                .in('source', params.sources)
                .eq('overall_status', status)
                .order('created_at', { ascending: true })
                .limit(limit)

            if (status === 'running') {
                query = query.or(
                    `fetch_started_at.lt.${params.staleCutoff},fetch_started_at.is.null`,
                )
            }
            if (params.parentRequestId) {
                query = query.eq('parent_request_id', params.parentRequestId)
            }
            return query
        }

        const { data: queued, error: queuedError } = await buildQuery(
            'queued',
            params.limit,
        )
        if (queuedError) throw queuedError

        const remaining = Math.max(params.limit - (queued?.length ?? 0), 0)
        if (remaining === 0) return queued ?? []

        const { data: stale, error: staleError } = await buildQuery(
            'running',
            remaining,
        )
        if (staleError) throw staleError
        return [...(queued ?? []), ...(stale ?? [])]
    }

    async claimBulkImportItem(params: {
        requestId: string
        userId?: string
        sources: string[]
        staleCutoff: string
        patch: Database['public']['Tables']['content_processing_requests']['Update']
    }): Promise<QueuedContentProcessingRequestRow | null> {
        const applyPatch = () => {
            const query = this.db
                .from('content_processing_requests')
                .update(params.patch)
                .eq('id', params.requestId)
                .in('source', params.sources)

            return params.userId === undefined
                ? query
                : query.eq('user_id', params.userId)
        }

        const { data: queued, error: queuedError } = await applyPatch()
            .eq('overall_status', 'queued')
            .select('id,parent_request_id,user_id,original_payload')
            .maybeSingle()
        if (queuedError) throw queuedError
        if (queued) return queued

        const { data, error } = await applyPatch()
            .eq('overall_status', 'running')
            .or(
                `fetch_started_at.lt.${params.staleCutoff},fetch_started_at.is.null`,
            )
            .select('id,parent_request_id,user_id,original_payload')
            .maybeSingle()
        if (error) throw error
        return data
    }

    async listMediaTranscriptionRequests(params: {
        source: string
        contentEntityId: string
        userId?: string
    }): Promise<MediaTranscriptionRequestStorageRow[]> {
        let query = this.db
            .from('content_processing_requests')
            .select(
                'id, source, original_payload, overall_status, enrichment_status, fetch_attempts, created_at',
            )
            .eq('source', params.source)
            .eq('content_entity_id', params.contentEntityId)

        if (params.userId) query = query.eq('user_id', params.userId)

        const { data, error } = await query
        if (error) throw error
        return data ?? []
    }

    async claimMediaTranscriptionRequest(params: {
        requestId: string
        overallStatus: string
        patch: Database['public']['Tables']['content_processing_requests']['Update']
        fetchAttempts: number
        expectedUpdatedAt?: string
    }): Promise<boolean> {
        let query = this.db
            .from('content_processing_requests')
            .update(params.patch)
            .eq('id', params.requestId)
            .eq('overall_status', params.overallStatus)

        if (params.expectedUpdatedAt !== undefined) {
            query = query
                .eq('updated_at', params.expectedUpdatedAt)
                .eq('fetch_attempts', params.fetchAttempts)
        }

        const { data, error } = await query.select('id').maybeSingle()
        if (error) throw error
        return Boolean(data)
    }

    async getLatestPdfIngestionSourcePath(
        contentEntityId: string,
    ): Promise<string | null> {
        const { data, error } = await this.db
            .from('pdf_ingestion_jobs')
            .select('source_storage_path')
            .eq('content_entity_id', contentEntityId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()

        if (error) throw error
        return data?.source_storage_path ?? null
    }

    async findActivePdfIngestionJobId(
        contentEntityId: string,
    ): Promise<string | null> {
        const { data, error } = await this.db
            .from('pdf_ingestion_jobs')
            .select('id')
            .eq('content_entity_id', contentEntityId)
            .in('status', ['pending', 'running'])
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()

        if (error) throw error
        return data?.id ?? null
    }

    async createPdfIngestionJob(row: PdfIngestionJobInsert): Promise<string> {
        const { data, error } = await this.db
            .from('pdf_ingestion_jobs')
            .insert(row)
            .select('id')
            .single()

        if (error) throw error
        if (!data?.id) throw new Error('Failed to create PDF ingestion job')
        return data.id
    }

    async getPdfIngestionIdentity(
        jobId: string,
    ): Promise<Pick<
        PdfIngestionJobRow,
        'content_entity_id' | 'status' | 'error_message' | 'options'
    > | null> {
        const { data, error } = await this.db
            .from('pdf_ingestion_jobs')
            .select('content_entity_id, status, error_message, options')
            .eq('id', jobId)
            .maybeSingle()

        if (error) throw error
        return data
    }

    async getFailureInboxContentEntity(
        contentEntityId: string,
    ): Promise<Pick<
        ContentEntityRow,
        'id' | 'type' | 'external_id' | 'metadata' | 'lifecycle_status'
    > | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, external_id, metadata, lifecycle_status')
            .eq('id', contentEntityId)
            .maybeSingle()

        if (error) throw error
        return data
    }

    async upsertFailureInboxEntry(entry: FailedUrlInboxInsert): Promise<void> {
        if (entry.user_id) {
            const { error } = await this.db
                .from('user_failed_url_inbox')
                .upsert(entry, { onConflict: 'user_id,normalized_url' })
            if (error) throw error
            return
        }

        const { data: existing, error: lookupError } = await this.db
            .from('user_failed_url_inbox')
            .select('id')
            .is('user_id', null)
            .eq('normalized_url', entry.normalized_url)
            .limit(1)
            .maybeSingle()
        if (lookupError) throw lookupError

        if (existing?.id) {
            const { user_id: _userId, ...updates } = entry
            const { error } = await this.db
                .from('user_failed_url_inbox')
                .update(updates)
                .eq('id', existing.id)
            if (error) throw error
            return
        }

        const { error } = await this.db
            .from('user_failed_url_inbox')
            .insert(entry)
        if (error) throw error
    }

    async deleteFailureInboxEntry(params: {
        normalizedUrl: string
        userId?: string | null
    }): Promise<void> {
        let query = this.db
            .from('user_failed_url_inbox')
            .delete()
            .eq('normalized_url', params.normalizedUrl)

        if (params.userId) {
            query = query.or(`user_id.eq.${params.userId},user_id.is.null`)
        } else {
            query = query.is('user_id', null)
        }

        await query
    }

    async getThreadSummarySelectorIds(params: {
        userId: string
        threadId: string
    }): Promise<string[]> {
        const { data: relationshipRows, error: relationshipError } =
            await this.db
                .from('content_entities_relationships')
                .select('target_id')
                .eq('source_id', params.threadId)

        if (relationshipError) {
            throw relationshipError
        }

        const targetIds = [
            ...new Set(
                (relationshipRows ?? [])
                    .map((row) => row.target_id)
                    .filter(
                        (id): id is string =>
                            typeof id === 'string' && id.length > 0,
                    ),
            ),
        ]

        if (targetIds.length === 0) {
            return []
        }

        const { data: selectorRows, error: selectorError } = await this.db
            .from('content_entities')
            .select('id, metadata')
            .in('id', targetIds)
            .eq('type', 'selector')
            .eq('user_id', params.userId)

        if (selectorError) {
            throw selectorError
        }

        return (selectorRows ?? [])
            .filter(
                (row) =>
                    isMetadataRecord(row.metadata) &&
                    row.metadata.selector_type === 'summary',
            )
            .map((row) => row.id)
    }
}
