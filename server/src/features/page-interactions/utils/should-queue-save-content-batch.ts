import {
    SAVE_CONTENT_BULK_IMPORT_THRESHOLD,
    type SaveContentBatchInput,
} from './save-content-entity-shared'

import { isSaveContentUrlInput } from './is-save-content-url-input'

export function shouldQueueSaveContentBatch(
    payload: SaveContentBatchInput,
): boolean {
    return (
        payload.items.length > SAVE_CONTENT_BULK_IMPORT_THRESHOLD &&
        payload.items.every(
            (item) =>
                isSaveContentUrlInput(item) ||
                'prefetchedXPost' in item ||
                'prefetchedXProfile' in item,
        )
    )
}
