import { ContentProcessingPendingError } from '~/features/content-processing/types'
import { type FunctionHandlerDeps } from './save-content-entity-shared'

export function trackProcessingFailure(params: {
    deps: FunctionHandlerDeps
    processingRequestId?: string
    promise: Promise<unknown>
}): Promise<unknown> {
    if (!params.processingRequestId) {
        return params.promise
    }

    return params.promise.catch(async (error) => {
        if (!(error instanceof ContentProcessingPendingError)) {
            await params.deps.pageInteractionsRuntimeWorkflow.contentProcessing.failCurrentContentProcessingStage(
                {
                    deps: params.deps,
                    requestId: params.processingRequestId,
                    error,
                },
            )
        }
        throw error
    })
}
