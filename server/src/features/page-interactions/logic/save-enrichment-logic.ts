import type {
    FunctionHandlerDeps,
    PageInteractionsRuntimeWorkflow,
} from '../../../functions/types'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type { SaveContentProvider } from '@app/common/features/page-interactions/cloud-functions/types'
import type { invokeEnrichContentFunction } from '../utils/invoke-enrich-content-function'
import { waitForContentEntityVisibility } from '../utils/wait-for-content-entity-visibility'

type IndexingRuntime = {
    userId: FunctionHandlerDeps['userId']
    backgroundTaskTracker: FunctionHandlerDeps['backgroundTaskTracker']
    indexContent: (
        payload: Parameters<PageInteractionsRuntimeWorkflow['indexContent']>[0],
    ) => ReturnType<PageInteractionsRuntimeWorkflow['indexContent']>
}

type EnrichmentRuntime = IndexingRuntime & {
    invokeEnrich: (
        params: Omit<Parameters<typeof invokeEnrichContentFunction>[0], 'deps'>,
    ) => ReturnType<typeof invokeEnrichContentFunction>
}

export class SaveEnrichmentLogic {
    constructor(
        private readonly deps: {
            storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'>
            services: Pick<FunctionHandlerDeps['services'], 'logger'>
            getWaitUntil: FunctionHandlerDeps['services']['edgeRuntime']['getWaitUntil']
        },
    ) {}

    scheduleEnrichContentInvocation(params: {
        runtime: EnrichmentRuntime
        contentEntityId: string
        contentType: string
        reason: 'insert' | 'update'
        skipMediaTranscription?: boolean
        deferIndexing?: boolean
        deferProcessingStageCompletion?: boolean
        skipBilling?: boolean
        provider?: SaveContentProvider
        processingRequestId?: string
        takeId?: string
        afterEnrichment?: (result: EnrichContentOutput) => Promise<void>
    }): void {
        const { afterEnrichment, runtime, ...invocationParams } = params
        const enrichmentPromise = runtime.invokeEnrich({
            ...invocationParams,
            bestEffort: true,
        })
        const invocationPromise = enrichmentPromise.then(async (result) => {
            if (!result && !params.deferIndexing) {
                // Enrichment failures must not make already-saved metadata
                // invisible to library search. Keep the failed enrichment state
                // for retry/diagnostics, but index the usable partial entity.
                this.scheduleDirectIndexContentInvocation({
                    runtime,
                    contentEntityId: params.contentEntityId,
                    contentType: params.contentType,
                    force: true,
                })
                return result
            }

            if (result && afterEnrichment) {
                await afterEnrichment(result)
            }

            return result
        })
        runtime.backgroundTaskTracker?.track({
            functionName: 'enrich-content',
            promise: invocationPromise,
            contextLabel: 'save-content-entity:enrich-content',
            payload: {
                entity_id: params.contentEntityId,
                type: params.contentType,
                reason: params.reason,
                waitForEnrichment: false,
                skipMediaTranscription: params.skipMediaTranscription,
                skipBilling: params.skipBilling,
                processingRequestId: params.processingRequestId,
                takeId: params.takeId,
            },
        })

        const waitUntil = this.deps.getWaitUntil()
        if (waitUntil) {
            waitUntil(invocationPromise)
            return
        }

        if (!runtime.backgroundTaskTracker) {
            void invocationPromise.catch((error) => {
                this.deps.services.logger.error(
                    'Scheduled content enrichment failed without a background task owner',
                    { error },
                )
            })
        }
    }

    scheduleDirectIndexContentInvocation(params: {
        runtime: IndexingRuntime
        contentEntityId: string
        contentType: string
        force?: boolean
        processingRequestId?: string
    }): void {
        const invocationPromise =
            this.triggerDirectIndexContentInvocation(params)
        params.runtime.backgroundTaskTracker?.track({
            functionName: 'index-content',
            promise: invocationPromise,
            contextLabel: 'save-content-entity:direct-index-content',
            payload: {
                entity_id: params.contentEntityId,
                type: params.contentType,
                force: params.force,
                processing_request_id: params.processingRequestId,
            },
        })

        const waitUntil = this.deps.getWaitUntil()
        if (waitUntil) {
            waitUntil(invocationPromise)
            return
        }

        void invocationPromise
    }

    private async triggerDirectIndexContentInvocation(params: {
        runtime: IndexingRuntime
        contentEntityId: string
        contentType: string
        force?: boolean
        processingRequestId?: string
    }): Promise<void> {
        await waitForContentEntityVisibility({
            deps: this.deps,
            contentEntityId: params.contentEntityId,
        })

        const payload = {
            entity_id: params.contentEntityId,
            type: params.contentType,
            force: params.force,
            user_id: params.runtime.userId ?? undefined,
            processing_request_id: params.processingRequestId,
            wait_for_indexing_fanout: false,
        }

        // The save pipeline builds this payload after it authorized the save, so it
        // runs as an internal call. Reusing the caller's user deps would apply the
        // public endpoint's ownership scope, which skips shared content entities.
        const result = await params.runtime.indexContent(payload)
        if (result.success === false) {
            throw new Error(
                result.message ??
                    'Direct index-content invocation returned success=false',
            )
        }
    }
}
