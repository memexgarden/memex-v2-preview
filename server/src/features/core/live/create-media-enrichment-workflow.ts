import { uploadRemoteImageWithRailwayFallback } from "~/features/content-enrichment/utils/remote-image-storage";
import { transcribeMediaUrlCandidatesWithBilling } from "~/features/content-enrichment/utils/transcribe-media-url-candidates-with-billing";
import { transcribeMediaUrlWithBilling } from "~/features/media-transcription/utils/transcribe-media-url-with-billing";
import type { TranscriptionWorkflow } from "~/features/transcription/types";
import type {
  MediaEnrichmentWorkflow,
  VideoSummaryWorkflow,
} from "../handlers/content-enrichment-workflow-types";
import { enrichVideoMediaSummaries } from "~/features/content-enrichment/handlers/video-enrichment-operations";
import { hasMissingVideoMediaSummaries } from "~/features/content-enrichment/utils/enrich-video-media-summaries";
import {
  RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
  RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
} from "../../content-enrichment/types";

export function createMediaEnrichmentWorkflow(
  transcriptionWorkflow: Pick<
    TranscriptionWorkflow,
    "prepareTranscriptionCharge"
  >,
): MediaEnrichmentWorkflow {
  return {
    RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
    RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
    uploadRemoteImageWithRailwayFallback,
    prepareTranscriptionCharge:
      transcriptionWorkflow.prepareTranscriptionCharge.bind(
        transcriptionWorkflow,
      ),
    transcribeMediaUrlWithBilling,
    transcribeMediaUrlCandidatesWithBilling,
  };
}

export function createVideoSummaryWorkflow(): VideoSummaryWorkflow {
  return {
    enrichVideoMediaSummaries,
    hasMissingVideoMediaSummaries,
  };
}
