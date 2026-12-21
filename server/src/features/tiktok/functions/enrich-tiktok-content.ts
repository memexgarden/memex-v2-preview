import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type { EnrichContentResult } from '../../../functions/utils/deferred-enrichment'
import type { EnrichTiktokContentInput } from '../types'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'

export async function enrichTiktokContent(
    payload: EnrichTiktokContentInput & { waitForEnrichment: true },
    deps: FunctionHandlerDeps,
): Promise<EnrichContentResult>
export async function enrichTiktokContent(
    payload: EnrichTiktokContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentOutput>
export async function enrichTiktokContent(
    payload: EnrichTiktokContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentResult> {
    return deps.tiktokEnrichmentWorkflow.enrichTiktokContent(
        payload,
        deps.userId,
    )
}

export const enrichTiktokContentOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    serviceAuth: backgroundWorkerServiceAuth,
}
