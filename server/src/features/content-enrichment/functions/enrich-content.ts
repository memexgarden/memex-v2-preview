import type {
    EnrichContentInput,
    EnrichContentOutput,
} from '@app/common/features/cloud-functions/services/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'
import { ContentEnrichmentLogic } from '../logic/content-enrichment-logic'

export { ContentEnrichmentLogic } from '../logic/content-enrichment-logic'

export async function enrichContent(
    payload: EnrichContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentOutput> {
    // A billing exemption is only honoured for the worker credential.
    return new ContentEnrichmentLogic(deps).enrichContent(
        deps.isServiceRequest
            ? payload
            : { ...payload, skipBilling: undefined },
    )
}

export const enrichContentOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    serviceAuth: backgroundWorkerServiceAuth,
}
