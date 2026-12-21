import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { EnrichContentResult } from '../../../functions/utils/deferred-enrichment'
import type { EnrichInstagramContentInput } from '../logic/instagram-enrichment-logic'

export async function enrichInstagramContent(
    payload: EnrichInstagramContentInput & { waitForEnrichment: true },
    deps: FunctionHandlerDeps,
): Promise<EnrichContentResult>
export async function enrichInstagramContent(
    payload: EnrichInstagramContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentOutput>
export async function enrichInstagramContent(
    payload: EnrichInstagramContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentResult> {
    return deps.contentEnrichmentWorkflow.enrichInstagramContent(payload, deps)
}

export const enrichInstagramContentOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}
