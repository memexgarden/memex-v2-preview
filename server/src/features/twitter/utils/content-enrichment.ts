import type { VideoSummaryWorkflow } from "../../core/handlers/content-enrichment-workflow-types";
import type { ImageAnalysisWorkflow } from "../../images/types";
import type {
  IdentifyTranscriptSpeakerIds,
  TranscribeMediaUrlCandidatesWithBilling,
} from "~/features/content-enrichment/types";
import type { createDeferredEnrichContentResult } from "../../core/utils/deferred-enrichment";
import type { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";

/** Content-enrichment and image-analysis capabilities composed by the dispatcher. */
export interface TwitterContentEnrichmentCollaborators
  extends
    Omit<ImageAnalysisWorkflow, "downloadTransformedStorageImage">,
    VideoSummaryWorkflow {
  transcribeMediaUrlCandidatesWithBilling: TranscribeMediaUrlCandidatesWithBilling;
  identifyTranscriptSpeakerIds: IdentifyTranscriptSpeakerIds;
  reportAsyncEnrichmentIssue: typeof reportAsyncEnrichmentIssue;
  createDeferredEnrichContentResult: typeof createDeferredEnrichContentResult;
}
