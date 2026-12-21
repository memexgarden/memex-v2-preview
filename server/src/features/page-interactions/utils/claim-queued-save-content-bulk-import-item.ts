import {
    QUEUED_SAVE_CONTENT_ITEM_SOURCES,
    type FunctionHandlerDeps,
    type QueuedSaveContentBulkImportItemRow,
} from './save-content-entity-shared'

export async function claimQueuedSaveContentBulkImportItem(params: {
    deps: { storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'> }
    itemRequestId: string
    claimUserId?: string
    staleAfterMs: number
}): Promise<QueuedSaveContentBulkImportItemRow | null> {
    const staleCutoff = new Date(Date.now() - params.staleAfterMs).toISOString()
    const now = new Date().toISOString()
    return (await params.deps.storage.pageInteractions.claimBulkImportItem({
        requestId: params.itemRequestId,
        userId: params.claimUserId,
        sources: [...QUEUED_SAVE_CONTENT_ITEM_SOURCES],
        staleCutoff,
        patch: {
            current_stage: 'fetch',
            overall_status: 'running',
            fetch_status: 'running',
            fetch_attempts: 1,
            fetch_error: null,
            fetch_started_at: now,
            fetch_finished_at: null,
            last_error_stage: null,
            last_error_message: null,
        },
    })) as QueuedSaveContentBulkImportItemRow | null
}
