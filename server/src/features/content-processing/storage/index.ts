import type {
    CommonDatabase,
    CommonJson,
} from '@app/common/storage/database-client-types'
import type { BackendDatabaseClient } from '../../../types/database'

export type ContentProcessingRequestRow =
    CommonDatabase['public']['Tables']['content_processing_requests']['Row']
export type ContentProcessingRequestInsert =
    CommonDatabase['public']['Tables']['content_processing_requests']['Insert']
export type ContentProcessingRequestUpdate =
    CommonDatabase['public']['Tables']['content_processing_requests']['Update']

export type ContentProcessingRetryCandidateRow = Pick<
    ContentProcessingRequestRow,
    'id' | 'fetch_attempts'
>

export type ActiveContentProcessingRequestForEntityRow = Pick<
    ContentProcessingRequestRow,
    'id' | 'current_stage' | 'overall_status' | 'source'
>

export type ContentProcessingStageAttemptsColumn =
    | 'fetch_attempts'
    | 'enrichment_attempts'
    | 'indexing_attempts'
    | 'auto_tagging_attempts'

export type ContentProcessingWaitStatusRow =
    CommonDatabase['public']['Functions']['get_content_processing_wait_status']['Returns'][number]

export type ContentProcessingIndexingWaitStatusRow = Pick<
    ContentProcessingRequestRow,
    | 'id'
    | 'current_stage'
    | 'overall_status'
    | 'fetch_status'
    | 'enrichment_status'
    | 'indexing_status'
    | 'auto_tagging_status'
    | 'indexing_started_at'
    | 'last_error_message'
> & { indexing_checkpoint: unknown }

/** What makes two save payloads the same item: its type and one id field. */
export type ContentProcessingPayloadIdentity = {
    type: string | null
    field: 'url' | 'external_id' | 'id'
    value: string
}

type ContentProcessingLockedUpdate = {
    requestId: string
    patch?: ContentProcessingRequestUpdate
    resultPatch?: CommonJson
    aiConnectionUnavailable?: CommonJson
    keepFailedStatus?: boolean
    reconcile?: boolean
}

export interface ContentProcessingStorageInterface {
    updateLockedRequest(params: ContentProcessingLockedUpdate): Promise<boolean>
    insertRequest(
        request: ContentProcessingRequestInsert,
    ): Promise<{ id: string }>
    /**
     * The failed request a new save reuses: the one for the same item when the
     * payload names it, otherwise the one with the same payload hash.
     */
    findFailedRetryCandidate(params: {
        source: string
        userId: string | null
        identity: ContentProcessingPayloadIdentity | null
        originalPayloadHash: string
    }): Promise<ContentProcessingRetryCandidateRow | null>
    updateRequest(
        requestId: string,
        patch: ContentProcessingRequestUpdate,
    ): Promise<void>
    updateRequestIfUnchanged(params: {
        requestId: string
        updatedAt: string
        patch: ContentProcessingRequestUpdate
    }): Promise<boolean>
    restartFailedFetch(params: {
        requestId: string
        fetchAttempts: number
        patch: ContentProcessingRequestUpdate
    }): Promise<{ id: string } | null>
    loadRequest(requestId: string): Promise<ContentProcessingRequestRow | null>
    loadMigrationSourceUserId(params: {
        runId: string
        destinationUserId: string
    }): Promise<string | null>
    findActiveRequest(params: {
        source: string
        contentEntityId?: string | null
        userId?: string | null
        parentRequestId?: string | null
    }): Promise<ContentProcessingRequestRow | null>
    listChildren(params: {
        parentRequestId: string
        source?: string
    }): Promise<ContentProcessingRequestRow[]>
    updateRequestAndReturn(
        requestId: string,
        patch: ContentProcessingRequestUpdate,
    ): Promise<ContentProcessingRequestRow>
    findActiveRequestForContentEntity(params: {
        contentEntityId: string
        excludeRequestId?: string
    }): Promise<ActiveContentProcessingRequestForEntityRow | null>
    loadStageAttempts(
        requestId: string,
        column: ContentProcessingStageAttemptsColumn,
    ): Promise<number>
    loadWaitStatus(
        requestId: string,
    ): Promise<ContentProcessingWaitStatusRow | null>
    loadIndexingWaitStatus(
        requestId: string,
    ): Promise<ContentProcessingIndexingWaitStatusRow | null>
}

export class ContentProcessingStorage implements ContentProcessingStorageInterface {
    constructor(private readonly db: BackendDatabaseClient) {}

    async loadMigrationSourceUserId(params: {
        runId: string
        destinationUserId: string
    }): Promise<string | null> {
        const { data, error } = await this.db
            .from('user_data_migration_runs')
            .select('legacy_firebase_uid')
            .eq('id', params.runId)
            .eq('destination_user_id', params.destinationUserId)
            .maybeSingle()
        if (error) throw error
        return data?.legacy_firebase_uid ?? null
    }

    async updateLockedRequest(
        params: ContentProcessingLockedUpdate,
    ): Promise<boolean> {
        const { data, error } = await this.db.rpc(
            'memex_update_content_processing_request',
            {
                p_request_id: params.requestId,
                p_patch: params.patch,
                p_result_patch: params.resultPatch,
                p_ai_connection_unavailable: params.aiConnectionUnavailable,
                p_keep_failed_status: params.keepFailedStatus,
                p_reconcile: params.reconcile,
            },
        )
        if (error) throw error
        return data
    }

    async loadIndexingWaitStatus(
        requestId: string,
    ): Promise<ContentProcessingIndexingWaitStatusRow | null> {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .select(
                'id, current_stage, overall_status, fetch_status, enrichment_status, indexing_status, auto_tagging_status, indexing_started_at, last_error_message, indexing_checkpoint:result_payload->indexingCheckpoint',
            )
            .eq('id', requestId)
            .maybeSingle()

        if (error) throw error
        return data
    }

    async insertRequest(
        request: ContentProcessingRequestInsert,
    ): Promise<{ id: string }> {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .insert(request)
            .select('id')
            .single()

        if (error) {
            throw error
        }

        return data
    }

    async findFailedRetryCandidate(params: {
        source: string
        userId: string | null
        identity: ContentProcessingPayloadIdentity | null
        originalPayloadHash: string
    }): Promise<ContentProcessingRetryCandidateRow | null> {
        let query = this.db
            .from('content_processing_requests')
            .select('id, fetch_attempts')
            .eq('source', params.source)
            .eq('overall_status', 'failed')
            .eq('current_stage', 'fetch')
            .eq('fetch_status', 'failed')
            .eq('last_error_stage', 'fetch')
            .is('parent_request_id', null)
            .order('created_at', { ascending: false })
            .limit(1)
        // Both lookups keep `original_payload_hash is not null`, the condition
        // of the partial index on failed requests, so the save hot path reads
        // only this user's failed requests.
        const identity = params.identity
        if (identity == null) {
            query = query.eq(
                'original_payload_hash',
                params.originalPayloadHash,
            )
        } else {
            query = query
                .not('original_payload_hash', 'is', null)
                .eq(
                    `original_payload->data->>${identity.field}`,
                    identity.value,
                )
            query =
                identity.type == null
                    ? query.is('original_payload->data->>type', null)
                    : query.eq('original_payload->data->>type', identity.type)
        }

        query =
            params.userId == null
                ? query.is('user_id', null)
                : query.eq('user_id', params.userId)

        const { data, error } = await query.maybeSingle()
        if (error) {
            throw error
        }

        return data
    }

    async updateRequest(
        requestId: string,
        patch: ContentProcessingRequestUpdate,
    ): Promise<void> {
        const { error } = await this.db
            .from('content_processing_requests')
            .update(patch)
            .eq('id', requestId)

        if (error) {
            throw error
        }
    }

    async updateRequestIfUnchanged(params: {
        requestId: string
        updatedAt: string
        patch: ContentProcessingRequestUpdate
    }): Promise<boolean> {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .update(params.patch)
            .eq('id', params.requestId)
            .eq('updated_at', params.updatedAt)
            .select('id')
            .maybeSingle()

        if (error) throw error
        return Boolean(data)
    }

    async restartFailedFetch(params: {
        requestId: string
        fetchAttempts: number
        patch: ContentProcessingRequestUpdate
    }): Promise<{ id: string } | null> {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .update(params.patch)
            .eq('id', params.requestId)
            .eq('overall_status', 'failed')
            .eq('current_stage', 'fetch')
            .eq('fetch_status', 'failed')
            .eq('last_error_stage', 'fetch')
            .eq('fetch_attempts', params.fetchAttempts)
            .select('id')
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async loadRequest(
        requestId: string,
    ): Promise<ContentProcessingRequestRow | null> {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .select('*')
            .eq('id', requestId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async findActiveRequest(params: {
        source: string
        contentEntityId?: string | null
        userId?: string | null
        parentRequestId?: string | null
    }): Promise<ContentProcessingRequestRow | null> {
        let query = this.db
            .from('content_processing_requests')
            .select('*')
            .eq('source', params.source)
            .in('overall_status', ['queued', 'running'])
            .order('created_at', { ascending: false })
            .limit(1)

        if (params.contentEntityId !== undefined) {
            query =
                params.contentEntityId == null
                    ? query.is('content_entity_id', null)
                    : query.eq('content_entity_id', params.contentEntityId)
        }
        if (params.userId !== undefined) {
            query =
                params.userId == null
                    ? query.is('user_id', null)
                    : query.eq('user_id', params.userId)
        }
        if (params.parentRequestId !== undefined) {
            query =
                params.parentRequestId == null
                    ? query.is('parent_request_id', null)
                    : query.eq('parent_request_id', params.parentRequestId)
        }

        const { data, error } = await query.maybeSingle()
        if (error) {
            throw error
        }

        return data
    }

    async listChildren(params: {
        parentRequestId: string
        source?: string
    }): Promise<ContentProcessingRequestRow[]> {
        let query = this.db
            .from('content_processing_requests')
            .select('*')
            .eq('parent_request_id', params.parentRequestId)
            .order('created_at', { ascending: true })

        if (params.source) {
            query = query.eq('source', params.source)
        }

        const { data, error } = await query
        if (error) {
            throw error
        }

        return data ?? []
    }

    async updateRequestAndReturn(
        requestId: string,
        patch: ContentProcessingRequestUpdate,
    ): Promise<ContentProcessingRequestRow> {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .update(patch)
            .eq('id', requestId)
            .select('*')
            .single()

        if (error) {
            throw error
        }

        return data
    }

    async findActiveRequestForContentEntity(params: {
        contentEntityId: string
        excludeRequestId?: string
    }): Promise<ActiveContentProcessingRequestForEntityRow | null> {
        let query = this.db
            .from('content_processing_requests')
            .select('id, current_stage, overall_status, source')
            .eq('content_entity_id', params.contentEntityId)
            .in('overall_status', ['queued', 'running'])
            .or(
                'enrichment_status.in.(pending,running),indexing_status.in.(pending,running)',
            )
            .order('created_at', { ascending: false })
            .limit(1)

        if (params.excludeRequestId) {
            query = query.neq('id', params.excludeRequestId)
        }

        const { data, error } = await query.maybeSingle()
        if (error) {
            throw error
        }

        return data
    }

    async loadStageAttempts(
        requestId: string,
        column: ContentProcessingStageAttemptsColumn,
    ): Promise<number> {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .select(column)
            .eq('id', requestId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return Number((data as Record<string, unknown> | null)?.[column]) || 0
    }

    async loadWaitStatus(
        requestId: string,
    ): Promise<ContentProcessingWaitStatusRow | null> {
        const { data, error } = await this.db
            .rpc('get_content_processing_wait_status', {
                p_request_id: requestId,
            })
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }
}
