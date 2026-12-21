import {
    SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY,
    SAVE_CONTENT_BULK_IMPORT_INITIAL_QUEUE_SIZE,
    SAVE_CONTENT_BULK_IMPORT_REFILL_QUEUE_SIZE,
    SAVE_CONTENT_BULK_IMPORT_STALE_AFTER_MS,
    type SaveContentBulkImportDrainConfig,
    type SaveContentBulkImportDrainInput,
} from './save-content-entity-shared'

import { normalizePositiveInteger } from './normalize-positive-integer'

export function getSaveContentBulkImportDrainConfig(
    input: SaveContentBulkImportDrainInput,
): SaveContentBulkImportDrainConfig {
    const concurrency = normalizePositiveInteger(
        input.concurrency,
        SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY,
        100,
    )
    return {
        concurrency,
        initialClaimBatchSize: normalizePositiveInteger(
            input.claimBatchSize ?? input.batchSize,
            SAVE_CONTENT_BULK_IMPORT_INITIAL_QUEUE_SIZE,
            500,
        ),
        refillBatchSize: normalizePositiveInteger(
            input.refillBatchSize,
            SAVE_CONTENT_BULK_IMPORT_REFILL_QUEUE_SIZE,
            500,
        ),
        staleAfterMs:
            normalizePositiveInteger(
                input.staleAfterMinutes,
                SAVE_CONTENT_BULK_IMPORT_STALE_AFTER_MS / (60 * 1000),
                24 * 60,
            ) *
            60 *
            1000,
    }
}
