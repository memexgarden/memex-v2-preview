import {
    QUEUED_SAVE_CONTENT_ITEM_SOURCES,
    type FunctionHandlerDeps,
    type QueuedSaveContentBulkImportItemRow,
} from './save-content-entity-shared'

export async function listQueuedSaveContentBulkImportItems(params: {
    deps: FunctionHandlerDeps
    limit: number
    parentRequestId?: string
    staleAfterMs: number
}): Promise<QueuedSaveContentBulkImportItemRow[]> {
    const staleCutoff = new Date(Date.now() - params.staleAfterMs).toISOString()
    return (await params.deps.storage.pageInteractions.listClaimableBulkImportItems(
        {
            sources: [...QUEUED_SAVE_CONTENT_ITEM_SOURCES],
            limit: params.limit,
            parentRequestId: params.parentRequestId,
            staleCutoff,
        },
    )) as QueuedSaveContentBulkImportItemRow[]
}
