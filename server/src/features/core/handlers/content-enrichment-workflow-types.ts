import type { EnrichYoutubeContentInput } from "~/features/youtube/types";
import type { TranscriptionWorkflow } from "../../transcription/types";
import type { BackendServicesModules } from "../types";
import type { ContentEntityRow } from "../utils/content-entity";
import type {
  EnrichContentResult,
  EnrichmentStopOptions,
} from "../utils/deferred-enrichment";
import type { FunctionHandlerDeps } from "./types";
import type { EnrichInstagramContentInput } from "../../instagram/types";
import type {
  EnrichLinkedInContentInput,
  EnrichLinkedInProfileContentInput,
} from "../../linkedIn/types";
import type { FacebookContentEnrichmentCollaborators } from "../../facebook/types";
import type { TwitterContentEnrichmentCollaborators } from "../../twitter/types";
import type { RedditContentEnrichmentCollaborators } from "../../reddit/types";
import type {
  VideoSummaryOperations,
  RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
  RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
  RemoteImageOperations,
  MediaCandidateOperations,
} from "../../content-enrichment/types";
import type { ContentProcessingOperations } from "../../content-processing/types";
import type { SocialProfileAssetOperations } from "../../social/types";
import type { MediaTranscriptionOperations } from "../../media-transcription/types";
import type { BookContentEntity } from "@app/common/features/page-interactions/types";
import type { BookMetadataPatch } from "../../books/types";

export type ContentEnrichmentEnricherInput = {
  entity_id: string;
  reason?: string;
  waitForEnrichment?: boolean;
  waitForIndexing?: boolean;
  skipMediaTranscription?: boolean;
  skipBilling?: boolean;
  processingRequestId?: string;
  takeId?: string;
  mediaIndex?: number;
};

export type ContentEnrichmentWorkflow = {
  enrichAnnotationContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichTiktokContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichRumbleContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichRumbleChannelContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichFacebookContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    collaborators: FacebookContentEnrichmentCollaborators,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichImageContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichBookContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichYoutubeContent: (
    payload: EnrichYoutubeContentInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichYoutubeChannelContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichTwitterContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    collaborators: TwitterContentEnrichmentCollaborators,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichTwitterProfileContent: (
    payload: ContentEnrichmentEnricherInput,
    userId: string | null,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichLinkedInContent: (
    payload: EnrichLinkedInContentInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichLinkedInProfileContent: (
    payload: EnrichLinkedInProfileContentInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichInstagramContent: (
    payload: EnrichInstagramContentInput,
    deps: FunctionHandlerDeps,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichRedditContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    collaborators: RedditContentEnrichmentCollaborators,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
  enrichSubredditContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    collaborators: RedditContentEnrichmentCollaborators,
    options?: EnrichmentStopOptions,
  ) => Promise<EnrichContentResult>;
};

export type VideoSummaryWorkflow = {
  enrichVideoMediaSummaries: VideoSummaryOperations["enrichVideoMediaSummaries"];
  hasMissingVideoMediaSummaries: VideoSummaryOperations["hasMissingVideoMediaSummaries"];
};

export type EnrichDefaultSummaryInput = {
  row: ContentEntityRow;
  userId?: string | null;
  processingRequestId?: string;
  signal?: AbortSignal;
};

export interface SummarizeForIndexingArgs {
  text: string;
  userId?: string | null;
  preserveTranscriptReferences?: boolean | "required";
  /** Ends the model request. The call then rejects without `onError`. */
  signal?: AbortSignal;
  /** Awaited before returning. */
  onError?: (error: unknown) => void | Promise<void>;
}

export type ContentSummaryWorkflow = {
  enrichDefaultContentSummary: (
    input: EnrichDefaultSummaryInput,
  ) => Promise<string | undefined>;
  summarizeForIndexing: (
    input: SummarizeForIndexingArgs,
  ) => Promise<string | undefined>;
  summarizeForDiscovery: (
    input: SummarizeForIndexingArgs,
  ) => Promise<string | undefined>;
};

/** The processing-request operations of the features that run after a save. */
export type ContentEnrichmentProcessingWorkflow = Pick<
  ContentProcessingOperations,
  | "markContentProcessingStageCompleted"
  | "markContentProcessingStageFailed"
  | "markContentProcessingStageRunning"
  | "markContentProcessingStageSkipped"
  | "reconcileContentProcessingRequest"
  | "recordAiConnectionUnavailable"
  | "recordSummaryAiConnectionUnavailable"
>;

export type SocialProfileAssetsWorkflow = {
  buildUnavatarUrl: SocialProfileAssetOperations["buildUnavatarUrl"];
  getSocialAvatarAssetPath: SocialProfileAssetOperations["getSocialAvatarAssetPath"];
  hasStoredImageAssetPath: SocialProfileAssetOperations["hasStoredImageAssetPath"];
  uploadRemoteProfileImageAssetFromSources: SocialProfileAssetOperations["uploadRemoteProfileImageAssetFromSources"];
};

export type MediaEnrichmentWorkflow = {
  RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION: typeof RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION;
  RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY: typeof RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY;
  uploadRemoteImageWithRailwayFallback: RemoteImageOperations["uploadRemoteImageWithRailwayFallback"];
  prepareTranscriptionCharge: TranscriptionWorkflow["prepareTranscriptionCharge"];
  transcribeMediaUrlWithBilling: MediaTranscriptionOperations["transcribeMediaUrlWithBilling"];
  transcribeMediaUrlCandidatesWithBilling: MediaCandidateOperations["transcribeMediaUrlCandidatesWithBilling"];
};

export type BookEnrichmentWorkflow = {
  enrichBook: (
    params: {
      entity: Partial<BookContentEntity>;
      services: Pick<BackendServicesModules, "books">;
    },
    options?: EnrichmentStopOptions,
  ) => Promise<BookMetadataPatch>;
};
