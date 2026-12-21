export type {
  EnrichContentResult,
  RecoverableEnrichContentOutput,
} from "../core/utils/deferred-enrichment";

export type {
  TranscriptionCandidateEmpty,
  TranscriptionCandidateSuccess,
} from "./utils/transcribe-media-url-candidates-with-billing";

export type TranscribeMediaUrlCandidatesWithBilling =
  typeof import("./utils/transcribe-media-url-candidates-with-billing").transcribeMediaUrlCandidatesWithBilling;

export type IdentifyTranscriptSpeakerIds =
  typeof import("./utils/speaker-identification").identifyTranscriptSpeakerIds;

export type EnrichVideoMediaSummaries =
  typeof import("./utils/enrich-video-media-summaries").enrichVideoMediaSummaries;

export type HasMissingVideoMediaSummaries =
  typeof import("./utils/enrich-video-media-summaries").hasMissingVideoMediaSummaries;

export type CreateDeferredEnrichContentResult =
  typeof import("../core/utils/deferred-enrichment").createDeferredEnrichContentResult;

export type ContentEnrichmentTiming = {
  speakerIdentification: boolean;
  transcription: boolean;
};
