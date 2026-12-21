import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'
import type { EnrichContentResult } from '../../content-enrichment/types'
import type { EnrichFacebookContentInput } from '../logic'
import { FacebookLogic as FacebookLogicImplementation } from '../logic'
import type { FacebookContentEnrichmentCollaborators } from '../content-enrichment'

export { FacebookLogic } from '../logic'
export type { EnrichFacebookContentInput } from '../logic'

export async function enrichFacebookContent(
    payload: EnrichFacebookContentInput & { waitForEnrichment: true },
    deps: WrapperDeps,
    contentEnrichment: FacebookContentEnrichmentCollaborators,
): Promise<EnrichContentResult>
export async function enrichFacebookContent(
    payload: EnrichFacebookContentInput,
    deps: WrapperDeps,
    contentEnrichment: FacebookContentEnrichmentCollaborators,
): Promise<EnrichContentOutput>
export async function enrichFacebookContent(
    payload: EnrichFacebookContentInput,
    deps: WrapperDeps,
    contentEnrichment: FacebookContentEnrichmentCollaborators,
): Promise<EnrichContentResult> {
    return new FacebookLogicImplementation(
        deps,
        contentEnrichment,
    ).enrichFacebookContent(payload)
}

export const enrichFacebookContentOptions: WrapperOptions = {
    requiresAuth: false,
    serviceAuth: backgroundWorkerServiceAuth,
}
