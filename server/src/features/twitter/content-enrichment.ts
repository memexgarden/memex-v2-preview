import type { VideoSummaryWorkflow } from '../../functions/types'
import type { ImageAnalysisWorkflow } from '../images/types'
import type {
    IdentifyTranscriptSpeakerIds,
    TranscribeMediaUrlCandidatesWithBilling,
} from '~/features/content-enrichment/types'
import type { createDeferredEnrichContentResult } from '../../functions/utils/deferred-enrichment'
import type { reportAsyncEnrichmentIssue } from '../../utils/async-enrichment-error-reporting'

/** Content-enrichment and image-analysis capabilities composed by the dispatcher. */
export interface TwitterContentEnrichmentCollaborators
    extends
        Omit<ImageAnalysisWorkflow, 'downloadTransformedStorageImage'>,
        VideoSummaryWorkflow {
    transcribeMediaUrlCandidatesWithBilling: TranscribeMediaUrlCandidatesWithBilling
    identifyTranscriptSpeakerIds: IdentifyTranscriptSpeakerIds
    reportAsyncEnrichmentIssue: typeof reportAsyncEnrichmentIssue
    createDeferredEnrichContentResult: typeof createDeferredEnrichContentResult
}
