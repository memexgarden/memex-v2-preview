import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

type EnrichAnnotationContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
}

export async function enrichAnnotationContent(
    payload: EnrichAnnotationContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentOutput> {
    const entityId = payload.entity_id?.trim()
    if (!entityId) {
        return {
            success: true,
            updated: false,
            message: 'No-op: missing entity_id',
        }
    }

    if (!deps.userId) {
        throw new Error('Authentication required')
    }

    return deps.annotationEnrichmentWorkflow.enrich({
        entityId,
        userId: deps.userId,
        waitForEnrichment: payload.waitForEnrichment,
    })
}

export const enrichAnnotationContentOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
