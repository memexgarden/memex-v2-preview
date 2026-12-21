import type {
    TranscribeMediaUrlCandidatesWithBilling,
    IdentifyTranscriptSpeakerIds,
    EnrichVideoMediaSummaries,
    HasMissingVideoMediaSummaries,
    CreateDeferredEnrichContentResult,
} from '../content-enrichment/types'

export interface FacebookContentEnrichmentCollaborators {
    transcribeMediaUrlCandidatesWithBilling: TranscribeMediaUrlCandidatesWithBilling
    identifyTranscriptSpeakerIds: IdentifyTranscriptSpeakerIds
    reportAsyncEnrichmentIssue: typeof import('../../utils/async-enrichment-error-reporting').reportAsyncEnrichmentIssue
    enrichVideoMediaSummaries: EnrichVideoMediaSummaries
    hasMissingVideoMediaSummaries: HasMissingVideoMediaSummaries
    createDeferredEnrichContentResult: CreateDeferredEnrichContentResult
}
