import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type { EnrichYoutubeContentInput } from '../types'
import type { EnrichContentResult } from '../../../functions/utils/deferred-enrichment'

export { EnrichYoutubeContentLogic } from '../logic/enrich-youtube-content-logic'
export type { EnrichYoutubeContentInput }

export async function enrichYoutubeContent(
    payload: EnrichYoutubeContentInput & { waitForEnrichment: true },
    deps: WrapperDeps,
): Promise<EnrichContentResult>
export async function enrichYoutubeContent(
    payload: EnrichYoutubeContentInput,
    deps: WrapperDeps,
): Promise<EnrichContentOutput>
export async function enrichYoutubeContent(
    payload: EnrichYoutubeContentInput,
    deps: WrapperDeps,
): Promise<EnrichContentResult> {
    return deps.contentEnrichmentWorkflow.enrichYoutubeContent(payload, deps)
}

export const enrichYoutubeContentOptions: WrapperOptions = {
    requiresAuth: false,
    serviceAuth: backgroundWorkerServiceAuth,
}
