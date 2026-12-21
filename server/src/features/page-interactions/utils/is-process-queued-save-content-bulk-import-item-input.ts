import {
    type ProcessQueuedSaveContentBulkImportItemInput,
    type SaveContentFunctionInput,
} from './save-content-entity-shared'

export function isProcessQueuedSaveContentBulkImportItemInput(
    payload: SaveContentFunctionInput,
): payload is ProcessQueuedSaveContentBulkImportItemInput {
    return (
        payload != null &&
        typeof payload === 'object' &&
        !Array.isArray(payload) &&
        (payload as { action?: unknown }).action ===
            'processQueuedSaveContentBulkImportItem'
    )
}
