import { type FunctionHandlerDeps } from './save-content-entity-shared'

export async function triggerSaveContentBulkImportRunnerBestEffort(params: {
    deps: {
        services: Pick<
            FunctionHandlerDeps['services'],
            'saveContentBulkImportRunner' | 'logger'
        >
    }
    parentRequestId: string
    requestedCount: number
}): Promise<void> {
    if (params.requestedCount <= 0) {
        return
    }

    try {
        await params.deps.services.saveContentBulkImportRunner.trigger({
            parentRequestId: params.parentRequestId,
            claimBatchSize: Math.min(Math.max(params.requestedCount, 100), 200),
            refillBatchSize: Math.min(params.requestedCount, 100),
        })
    } catch (error) {
        params.deps.services.logger.warn(
            'Failed to trigger save content bulk import worker; queued rows will be picked up by the periodic sweeper',
            { error },
        )
    }
}
