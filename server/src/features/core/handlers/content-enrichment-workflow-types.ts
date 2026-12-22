import type { EnrichInstagramContentInput } from "../../instagram/logic/instagram-enrichment-logic";
import type { EnrichLinkedInContentInput } from "../../linkedIn/logic/linkedin-post-enrichment-logic";
import type { EnrichLinkedInProfileContentInput } from "../../linkedIn/logic/linkedin-profile-enrichment-logic";
import type { EnrichYoutubeContentInput } from "~/features/youtube/types";
import type { TranscriptionWorkflow } from "../../transcription/types";
import type { BackendServicesModules } from "../services/types";
import type { ContentEntityRow } from "../utils/content-entity";
import type { EnrichContentResult } from "../utils/deferred-enrichment";
import type { FunctionHandlerDeps } from "./types";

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
  ) => Promise<EnrichContentResult>;
  enrichTiktokContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichRumbleContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichRumbleChannelContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichFacebookContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    collaborators: import("../../facebook/types").FacebookContentEnrichmentCollaborators,
  ) => Promise<EnrichContentResult>;
  enrichImageContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichBookContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichYoutubeContent: (
    payload: EnrichYoutubeContentInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichYoutubeChannelContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichTwitterContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    collaborators: import("../../twitter/types").TwitterContentEnrichmentCollaborators,
  ) => Promise<EnrichContentResult>;
  enrichTwitterProfileContent: (
    payload: ContentEnrichmentEnricherInput,
    userId: string | null,
  ) => Promise<EnrichContentResult>;
  enrichLinkedInContent: (
    payload: EnrichLinkedInContentInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichLinkedInProfileContent: (
    payload: EnrichLinkedInProfileContentInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichInstagramContent: (
    payload: EnrichInstagramContentInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichContentResult>;
  enrichRedditContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    collaborators: import("../../reddit/types").RedditContentEnrichmentCollaborators,
  ) => Promise<EnrichContentResult>;
  enrichSubredditContent: (
    payload: ContentEnrichmentEnricherInput,
    deps: FunctionHandlerDeps,
    collaborators: import("../../reddit/types").RedditContentEnrichmentCollaborators,
  ) => Promise<EnrichContentResult>;
};

export type VideoSummaryWorkflow = {
  enrichVideoMediaSummaries: typeof import("../../content-enrichment/utils/enrich-video-media-summaries").enrichVideoMediaSummaries;
  hasMissingVideoMediaSummaries: typeof import("../../content-enrichment/utils/enrich-video-media-summaries").hasMissingVideoMediaSummaries;
};

export type EnrichDefaultSummaryInput = {
  row: ContentEntityRow;
  userId?: string | null;
  processingRequestId?: string;
};

export interface SummarizeForIndexingArgs {
  text: string;
  userId?: string | null;
  preserveTranscriptReferences?: boolean | "required";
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

export type ContentEnrichmentProcessingWorkflow = {
  recordSummaryAiConnectionUnavailable: typeof import("../../content-processing/utils/processing-requests").recordSummaryAiConnectionUnavailable;
};

export type SocialProfileAssetsWorkflow = {
  buildUnavatarUrl: typeof import("../../social/utils/profile-assets").buildUnavatarUrl;
  getSocialAvatarAssetPath: typeof import("../../social/utils/profile-assets").getSocialAvatarAssetPath;
  hasStoredImageAssetPath: typeof import("../../social/utils/profile-assets").hasStoredImageAssetPath;
  uploadRemoteProfileImageAssetFromSources: typeof import("../../social/utils/profile-assets").uploadRemoteProfileImageAssetFromSources;
};

export type MediaEnrichmentWorkflow = {
  RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION: typeof import("../../content-enrichment/utils/remote-image-storage").RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION;
  RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY: typeof import("../../content-enrichment/utils/remote-image-storage").RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY;
  uploadRemoteImageWithRailwayFallback: typeof import("../../content-enrichment/utils/remote-image-storage").uploadRemoteImageWithRailwayFallback;
  prepareTranscriptionCharge: TranscriptionWorkflow["prepareTranscriptionCharge"];
  transcribeMediaUrlWithBilling: typeof import("../../media-transcription/utils/transcribe-media-url-with-billing").transcribeMediaUrlWithBilling;
  transcribeMediaUrlCandidatesWithBilling: typeof import("../../content-enrichment/utils/transcribe-media-url-candidates-with-billing").transcribeMediaUrlCandidatesWithBilling;
};

export type BookEnrichmentWorkflow = {
  enrichBook: (params: {
    entity: Partial<
      import("@app/common/features/page-interactions/types").BookContentEntity
    >;
    services: Pick<BackendServicesModules, "books">;
  }) => Promise<import("../../books/types").BookMetadataPatch>;
};
