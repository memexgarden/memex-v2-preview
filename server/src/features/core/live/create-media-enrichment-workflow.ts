import {
  RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
  RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
  uploadRemoteImageWithRailwayFallback,
} from "~/features/content-enrichment/utils/remote-image-storage";
import { transcribeMediaUrlCandidatesWithBilling } from "~/features/content-enrichment/utils/transcribe-media-url-candidates-with-billing";
import { transcribeMediaUrlWithBilling } from "~/features/media-transcription/utils/transcribe-media-url-with-billing";
import type { TranscriptionWorkflow } from "~/features/transcription/types";
import type { MediaEnrichmentWorkflow } from "../handlers/types";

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
