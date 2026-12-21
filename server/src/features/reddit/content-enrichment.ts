import type {
    CreateDeferredEnrichContentResult,
    EnrichVideoMediaSummaries,
    HasMissingVideoMediaSummaries,
    IdentifyTranscriptSpeakerIds,
    TranscribeMediaUrlCandidatesWithBilling,
} from '../content-enrichment/types'

/**
 * Content-enrichment-owned operations supplied at the dispatcher boundary.
 * Reddit enrichment remains independent of the content-enrichment feature.
 */
export interface RedditContentEnrichmentCollaborators {
    transcribeMediaUrlCandidatesWithBilling: TranscribeMediaUrlCandidatesWithBilling
    identifyTranscriptSpeakerIds: IdentifyTranscriptSpeakerIds
    reportAsyncEnrichmentIssue: typeof import('../../utils/async-enrichment-error-reporting').reportAsyncEnrichmentIssue
    enrichVideoMediaSummaries: EnrichVideoMediaSummaries
    hasMissingVideoMediaSummaries: HasMissingVideoMediaSummaries
    createDeferredEnrichContentResult: CreateDeferredEnrichContentResult
}
