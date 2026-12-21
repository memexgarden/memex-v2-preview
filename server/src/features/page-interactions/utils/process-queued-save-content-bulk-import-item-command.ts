import {
    isUuidString,
    type FunctionHandlerDeps,
    type ProcessQueuedSaveContentBulkImportItemInput,
    type ProcessQueuedSaveContentBulkImportItemOutput,
} from './save-content-entity-shared'

import { getSaveContentBulkImportDrainConfig } from './get-save-content-bulk-import-drain-config'
import type { SaveContentEntityWithProcessingRequestOperation } from './save-content-workflow-ports'

export async function processQueuedSaveContentBulkImportItemCommand(
    input: ProcessQueuedSaveContentBulkImportItemInput,
    deps: FunctionHandlerDeps,
    saveContentEntityWithProcessingRequest: SaveContentEntityWithProcessingRequestOperation,
): Promise<ProcessQueuedSaveContentBulkImportItemOutput> {
    if (!isUuidString(input.processingRequestId)) {
        throw new Error('processingRequestId must be a valid UUID')
    }

    const claimUserId = deps.isServiceRequest ? undefined : deps.userId
    if (claimUserId === null) {
        throw new Error('Authentication required')
    }

    const config = getSaveContentBulkImportDrainConfig({
        staleAfterMinutes: input.staleAfterMinutes,
    })
    const result =
        await deps.pageInteractionsRuntimeWorkflow.processQueuedSaveContentBulkImportItem(
            {
                deps,
                itemRequestId: input.processingRequestId,
                claimUserId,
                staleAfterMs: config.staleAfterMs,
                saveContentEntityWithProcessingRequest,
            },
        )

    if (result.parentRequestId) {
        await deps.pageInteractionsRuntimeWorkflow.refreshSaveContentBulkImportParent(
            {
                deps,
                parentRequestId: result.parentRequestId,
            },
        )
    }

    return {
        ok: true,
        claimed: result.claimed,
        failed: result.failed,
        parentRequestId: result.parentRequestId,
    }
}
