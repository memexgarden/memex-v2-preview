import {
    SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
    type FunctionHandlerDeps,
} from './save-content-entity-shared'

export async function summarizeSaveContentBulkImportChildren(params: {
    deps: { storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'> }
    parentRequestId: string
}): Promise<{
    total: number
    processed: number
    failed: number
    pending: number
}> {
    const data =
        await params.deps.storage.pageInteractions.listBulkImportChildStatuses(
            params.parentRequestId,
            SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
        )

    let processed = 0
    let failed = 0
    for (const row of data) {
        if (row.overall_status === 'failed' || row.fetch_status === 'failed') {
            failed += 1
            processed += 1
        } else if (
            row.fetch_status === 'completed' ||
            row.fetch_status === 'skipped'
        ) {
            processed += 1
        }
    }

    const total = data.length
    return {
        total,
        processed,
        failed,
        pending: Math.max(0, total - processed),
    }
}
