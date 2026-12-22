import type {
  EnrichContentInput,
  EnrichContentOutput,
} from "@app/common/features/cloud-functions/services/types";

export type {
  EnrichContentResult,
  RecoverableEnrichContentOutput,
} from "../core/utils/deferred-enrichment";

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

export interface ContentEnrichmentLogicInterface {
  enrichContent(payload: EnrichContentInput): Promise<EnrichContentOutput>;
}
