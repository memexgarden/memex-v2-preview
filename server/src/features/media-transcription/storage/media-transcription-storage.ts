import type { BackendDatabaseClient } from '../../../types/database'

export type MediaTranscriptionProcessingRequest = {
    id: string
    parent_request_id: string | null
    source: string
    user_id: string | null
    content_entity_id: string | null
    content_type: string | null
    original_payload: unknown
    current_stage: string
    overall_status: string
    fetch_status: string
    enrichment_status: string
    indexing_status: string
    auto_tagging_status: string
    fetch_attempts: number
    created_at: string
    updated_at: string
}

const MEDIA_TRANSCRIPTION_SELECT =
    'id,parent_request_id,source,user_id,content_entity_id,content_type,original_payload,current_stage,overall_status,fetch_status,enrichment_status,indexing_status,auto_tagging_status,fetch_attempts,created_at,updated_at'

export interface MediaTranscriptionStorageInterface {
    listProcessingRequestsByIds(params: {
        sources: string[]
        requestIds: string[]
    }): Promise<MediaTranscriptionProcessingRequest[]>
    listProcessingRequestsByStatus(params: {
        sources: string[]
        overallStatus: string
        limit: number
        contentEntityId?: string
        updatedBefore?: string
    }): Promise<MediaTranscriptionProcessingRequest[]>
}

export class MediaTranscriptionStorage implements MediaTranscriptionStorageInterface {
    constructor(private readonly db: BackendDatabaseClient) {}

    async listProcessingRequestsByIds(params: {
        sources: string[]
        requestIds: string[]
    }): Promise<MediaTranscriptionProcessingRequest[]> {
        const { data, error } = await this.db
            .from('content_processing_requests')
            .select(MEDIA_TRANSCRIPTION_SELECT)
            .in('source', params.sources)
            .in('id', params.requestIds)

        if (error) {
            throw error
        }
        return data ?? []
    }

    async listProcessingRequestsByStatus(params: {
        sources: string[]
        overallStatus: string
        limit: number
        contentEntityId?: string
        updatedBefore?: string
    }): Promise<MediaTranscriptionProcessingRequest[]> {
        let query = this.db
            .from('content_processing_requests')
            .select(MEDIA_TRANSCRIPTION_SELECT)
            .in('source', params.sources)
            .eq('overall_status', params.overallStatus)
            .order('created_at', { ascending: true })
            .limit(params.limit)

        if (params.contentEntityId) {
            query = query.eq('content_entity_id', params.contentEntityId)
        }
        if (params.updatedBefore) {
            query = query.lt('updated_at', params.updatedBefore)
        }

        const { data, error } = await query
        if (error) {
            throw error
        }
        return data ?? []
    }
}
