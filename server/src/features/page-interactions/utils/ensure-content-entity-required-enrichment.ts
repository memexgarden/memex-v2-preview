import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { invokeEnrichContentAndEnsureSuccess } from '../../../functions/internal-invoke'
import type { FunctionHandlerDeps } from '../../../functions/types'

export function ensureContentEntityRequiredEnrichment(params: {
    deps: FunctionHandlerDeps
    entity: ContentEntity
    allowUnavailableTranscripts?: boolean
}): Promise<ContentEntity> {
    const { deps, ...input } = params
    return deps.pageInteractionsRuntimeWorkflow.enrichment.ensureContentEntityRequiredEnrichment(
        {
            ...input,
            invokeEnrichment: (payload) =>
                invokeEnrichContentAndEnsureSuccess(deps, payload),
        },
    )
}
