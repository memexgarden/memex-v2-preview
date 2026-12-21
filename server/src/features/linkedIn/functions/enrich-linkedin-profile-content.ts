import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { EnrichContentResult } from '../../../functions/utils/deferred-enrichment'
import type { EnrichLinkedInProfileContentInput } from '../logic/linkedin-profile-enrichment-logic'

export async function enrichLinkedInProfileContent(
    payload: EnrichLinkedInProfileContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentResult> {
    return deps.contentEnrichmentWorkflow.enrichLinkedInProfileContent(
        payload,
        deps,
    )
}

export const enrichLinkedInProfileContentOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}
