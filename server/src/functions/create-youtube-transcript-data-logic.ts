import { uploadRemoteImageWithRailwayFallback } from '~/features/content-enrichment/utils/remote-image-storage'
import { transcribeMediaUrlCandidatesWithBilling } from '~/features/content-enrichment/utils/transcribe-media-url-candidates-with-billing'
import { SocialContentProviderError } from '~/features/social-content/services'
import { YoutubeTranscriptDataLogic } from '~/features/youtube/logic/youtube-transcript-data-logic'
import type { FunctionHandlerDeps } from './types'

export function createYoutubeTranscriptDataLogic({
    db,
    services,
    storage,
    contentBillingWorkflow,
    mediaEnrichmentWorkflow,
    mediaTranscriptionTimingLogs,
}: Pick<
    FunctionHandlerDeps,
    | 'db'
    | 'services'
    | 'storage'
    | 'contentBillingWorkflow'
    | 'mediaEnrichmentWorkflow'
    | 'mediaTranscriptionTimingLogs'
>) {
    return new YoutubeTranscriptDataLogic({
        db,
        services,
        storage,
        contentBillingWorkflow,
        mediaEnrichmentWorkflow,
        mediaTranscriptionTimingLogs,
        uploadRemoteImageWithRailwayFallback,
        transcribeMediaUrlCandidatesWithBilling,
        isMissingCaptionError: (error) =>
            error instanceof SocialContentProviderError &&
            error.code === 'not_found',
    })
}
