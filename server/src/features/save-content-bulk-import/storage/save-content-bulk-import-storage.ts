import type { BackendDatabaseClient } from '../../../types/database'

export interface QueuedSaveContentItem {
    id: string
    parent_request_id: string | null
}

export interface ListQueuedSaveContentItemsInput {
    limit: number
    parentRequestId?: string
    staleAfterMinutes: number
}

export interface SaveContentBulkImportStorageInterface {
    listQueuedItems(
        input: ListQueuedSaveContentItemsInput,
    ): Promise<QueuedSaveContentItem[]>
}

const QUEUED_SAVE_CONTENT_ITEM_SOURCES = [
    'save-content-bulk-import-item',
    'memex-v1-content-migration',
]

export class SaveContentBulkImportStorage implements SaveContentBulkImportStorageInterface {
    constructor(private readonly db: BackendDatabaseClient) {}

    async listQueuedItems({
        limit,
        parentRequestId,
        staleAfterMinutes,
    }: ListQueuedSaveContentItemsInput): Promise<QueuedSaveContentItem[]> {
        const staleAfterMs = staleAfterMinutes * 60 * 1000
        const staleCutoff = new Date(Date.now() - staleAfterMs).toISOString()
        let queuedQuery = this.db
            .from('content_processing_requests')
            .select('id,parent_request_id')
            .in('source', QUEUED_SAVE_CONTENT_ITEM_SOURCES)
            .eq('overall_status', 'queued')
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .limit(limit)

        if (parentRequestId) {
            queuedQuery = queuedQuery.eq('parent_request_id', parentRequestId)
        }

        const { data: queuedRows, error: queuedError } = await queuedQuery
        if (queuedError) {
            throw queuedError
        }

        const remainingLimit = Math.max(limit - (queuedRows?.length ?? 0), 0)
        if (remainingLimit === 0) {
            return queuedRows ?? []
        }

        let staleQuery = this.db
            .from('content_processing_requests')
            .select('id,parent_request_id')
            .in('source', QUEUED_SAVE_CONTENT_ITEM_SOURCES)
            .eq('overall_status', 'running')
            .lt('updated_at', staleCutoff)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .limit(remainingLimit)

        if (parentRequestId) {
            staleQuery = staleQuery.eq('parent_request_id', parentRequestId)
        }

        const { data: staleRows, error: staleError } = await staleQuery
        if (staleError) {
            throw staleError
        }

        return [...(queuedRows ?? []), ...(staleRows ?? [])]
    }
}
