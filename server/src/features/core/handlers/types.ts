import type { EntitlementsFunctionWorkflowDeps } from "./entitlements-workflow-types";
import type { ContentBillingWorkflow as ContentBillingMethods } from "../../entitlements/types";
import type {
  EnrichKindleClippingsBooksInput,
  EnrichKindleClippingsBooksOutput,
} from "@app/common/features/kindle-clippings/types";
import type {
  ContentEnrichmentEnricherInput,
  ContentEnrichmentWorkflow,
} from "./content-enrichment-workflow-types";
import type {
  AsyncFailureInbox,
  MediaTranscriptionQueue,
  PageContentRetrieval,
  SaveContentEnrichment,
  SaveContentPreparation,
  SaveContentSharing,
  UrlSavePreparation,
} from "../../page-interactions/types";
import type {
  CloudFunctionMap,
  CloudFunctionName,
} from "@app/common/features/cloud-functions/services/types";
import type {
  LinkedInContentEntity,
  VideoMediaEntry,
  YoutubeChannelContentEntity,
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import type { YoutubeTranscriptWorkflow } from "./youtube-workflow-types";
export type { YoutubeTranscriptWorkflow } from "./youtube-workflow-types";
import type { YoutubeTranscriptDataLogic } from "~/features/youtube/logic/youtube-transcript-data-logic";
import type { UsersWorkflow } from "../../users/types";
import type { BackendServicesModules } from "../services/types";
import type { BackendStorageModules } from "../storage/types";
import type { BackendDatabaseClient } from "../database/database";
import type {
  AIModelSelection,
  AiProviderGatewayErrorCode,
} from "@app/common/features/entitlements/ai-billing";
import type { UserSettings } from "@app/common/features/users/types";
import type {
  AIChatNonStreamingOptions,
  OpenRouterModelSummary,
} from "@app/common/features/ai-chat/types";
import type { ContentEntityRow } from "../utils/content-entity";
import type { OpenRouterBillingContext } from "../../open-router/types";
import type { AiBillingLogic } from "../../ai-billing/logic/ai-billing-logic";
import type { AiProviderGatewayLogic } from "../../ai-billing/logic/ai-provider-gateway-logic";
import type { AIModelCatalogLogic } from "../../ai-model-catalog/logic/ai-model-catalog-logic";
import type { AnnotationEnrichmentLogic } from "../../annotations/logic/annotation-enrichment-logic";
import type { ProviderRuntimeTaskWorkflow } from "../../ai-runtime/types";
import type { BlogLogic } from "../../blog/logic/blog-logic";
import type { McpOAuthClientSource } from "../../mcp-server/types";
import type { RailwayDeploymentWebhookWorkflow } from "../../railway-monitoring/types";
import type { RedditMediaWorkflow } from "../../reddit/types";
import type { SocialSaveWorkflow } from "./social-save-workflow";
import type { ContentProcessingWorkflow } from "./content-processing-workflow";
import type { ContentApiWorkflow } from "../../content-api/types";
import type { MemexServicesLogic } from "../../memex-services/logic/memex-services-logic";
import type { BackendWorkflows } from "../live/workflows";
import type { QdrantChunkIndexingLogicPlugin } from "../../search/logic/qdrant-chunk-indexing-logic-plugin";
import type { JevSearchQueryClassificationLogic } from "../../search/logic/jev-search-query-classification-logic";
import type { JevNamedEntityAmbiguityLogic } from "../../search/logic/jev-named-entity-ambiguity-logic";
import type { JevSearchRerankLogic } from "../../search/logic/jev-search-rerank-logic";
import type { SearchRerankLogic } from "../../search/logic/search-rerank-logic";
import type { SearchRetrievalLogic } from "../../search/logic/search-retrieval-logic";
import type { SearchEntitiesFilters } from "@app/common/features/search/types";
import type {
  resolveSearchFilterViewKeywords,
  resolveViewExpressionContentEntityIds,
} from "../../search/utils/qdrant-view-keywords";
import type { SearchL1Cache } from "../../search/utils/search-l1-cache";
import type { TwitterBotWorkflow } from "../../twitter-bot/types";
import type { SharingAccessWorkflow } from "../../sharing/utils/access";
import type { ContentEnrichmentTiming } from "../../content-enrichment/types";
import type {
  ImageAnalysisWorkflow,
  ImageProxyWorkflow,
  PrepareImageUploadWorkflow,
  UploadImageWorkflow,
} from "../../images/types";
import type { TwitterWorkflow } from "../../twitter/types";

import type {
  TiktokEnrichmentWorkflow,
  TiktokSaveWorkflow,
} from "../../tiktok/types";
import type { TranscriptionWorkflow } from "../../transcription/types";
import type { TranscriptionsWorkflow } from "../../transcriptions/types";
import type { VoiceInputWorkflow } from "../../voice-input/types";

import type { ViewReadAccessWorkflow, ViewsWorkflow } from "../../views/types";

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest]
  ? Rest
  : never;

export type { FunctionHandlerOptions } from "./function-handler-options";

export type BackgroundFunctionTaskTracker = {
  track: (params: {
    functionName: string;
    promise: Promise<unknown>;
    contextLabel: string;
    payload?: Record<string, unknown>;
  }) => void;
};

export type {
  ContentEnrichmentEnricherInput,
  ContentEnrichmentWorkflow,
} from "./content-enrichment-workflow-types";

export type SharingRuntimeWorkflow = {
  getInviteRedirectBaseUrl: () => string;
  normalizeInviteEmails: typeof import("../../sharing/utils/sharing-utils").normalizeInviteEmails;
  publicSharedResourceContributeGrantRole: typeof import("../../sharing/utils/sharing-utils").PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE;
  sendSharedResourceInvites: (
    params: Parameters<
      import("../../sharing/logic/sharing-logic").SharingLogic["sendSharedResourceInvites"]
    >[0] & {
      deps: FunctionHandlerDeps;
    },
  ) => Promise<void>;
  saveContentEntity: typeof import("../../page-interactions/handlers/save-content-entity").saveContentEntity;
  searchContentApi: import("../../search/logic/search-content-api-logic").SearchContentApiLogic["execute"];
};

type SearchContentIndexingOperation<
  Method extends
    | "collectUserSearchIndexTargets"
    | "deleteSearchContentPoints"
    | "syncDeletedUserSearchIndex"
    | "syncSearchContentUserIds",
> = (
  input: Parameters<QdrantChunkIndexingLogicPlugin[Method]>[0] & {
    deps: {
      storage: Pick<BackendStorageModules, "search" | "searchQdrant">;
    };
  },
) => ReturnType<QdrantChunkIndexingLogicPlugin[Method]>;

export type SearchWorkflow = {
  getLibraryInvalidationListener: () => import("../../search/utils/library-invalidation-listener").LibraryInvalidationListener;
  searchSessionStore: import("../../search/utils/search-session-store").SearchSessionStore;
  functionRegion: string | null;
  searchContentApi: import("../../search/logic/search-content-api-logic").SearchContentApiLogic["execute"];
  prepareSearchContentChunks: QdrantChunkIndexingLogicPlugin["prepare"];
  syncSearchContentChunks: QdrantChunkIndexingLogicPlugin["syncEntity"];
  cache: Pick<
    SearchL1Cache,
    "getOrLoadRewrite" | "setRewrite" | "getOrLoadEmbedding" | "setEmbedding"
  >;
  directQdrantUserScopeEnabled: boolean;
  retrieve: SearchRetrievalLogic["execute"];
  classifyJev: JevSearchQueryClassificationLogic["classify"];
  resolveNamedEntityAmbiguityJev: JevNamedEntityAmbiguityLogic["resolve"];
  rerankJev: JevSearchRerankLogic["rerank"];
  rerankCandidates: SearchRerankLogic["rerankCandidates"];
  resolveSearchFilterViewKeywords: <T extends SearchEntitiesFilters>(
    input: Omit<
      Parameters<typeof resolveSearchFilterViewKeywords<T>>[0],
      "viewStorage" | "qdrant"
    >,
  ) => Promise<T>;
  resolveViewExpressionContentEntityIds: (
    input: Omit<
      Parameters<typeof resolveViewExpressionContentEntityIds>[0],
      "viewStorage" | "qdrant"
    >,
  ) => Promise<string[]>;
  collectUserSearchIndexTargets: SearchContentIndexingOperation<"collectUserSearchIndexTargets">;
  deleteSearchContentPoints: SearchContentIndexingOperation<"deleteSearchContentPoints">;
  syncDeletedUserSearchIndex: SearchContentIndexingOperation<"syncDeletedUserSearchIndex">;
  syncSearchContentUserIds: SearchContentIndexingOperation<"syncSearchContentUserIds">;
};

export type SearchRuntimeWorkflow = {
  resolveLandingDemoOwnerUserId: typeof import("../../demo-mode/utils/landing-demo").resolveLandingDemoOwnerUserId;
  resolveMediaRangeTextFromYoutubeEntity: typeof import("../../page-interactions/utils/media-range-selector-text").resolveMediaRangeTextFromYoutubeEntity;
  normalizeWebContentEntitiesForResponse: typeof import("../../page-interactions/utils/normalize-web-content-entity").normalizeWebContentEntitiesForResponse;
  markContentProcessingStageCompleted: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageCompleted;
  markContentProcessingStageFailed: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageFailed;
  markContentProcessingStageRunning: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageRunning;
  markContentProcessingStageSkipped: typeof import("../../content-processing/utils/processing-requests").markContentProcessingStageSkipped;
  patchContentProcessingResult: typeof import("../../content-processing/utils/processing-requests").patchContentProcessingResult;
  isFeatureEnabledForUser: typeof import("../../feature-flags/logic/feature-flags-logic").isFeatureEnabledForUser;
  executeProviderRuntimeTask: ProviderRuntimeTaskWorkflow["executeProviderRuntimeTask"];
  recordUserQueryEvent: typeof import("../../query-tracking/utils/record-user-query-event").recordUserQueryEvent;
  resolveApiRouting: typeof import("../../self-hosting/runtime/api-routing").resolveApiRouting;
  clearViewReadAccessCache: typeof import("../../views/logic/view-read-access-logic").clearViewReadAccessCache;
  invalidateViewReadAccessCache: typeof import("../../views/logic/view-read-access-logic").invalidateViewReadAccessCache;
  assertViewsAccessible: (
    deps: FunctionHandlerDeps,
    viewIds: string[],
  ) => Promise<void>;
  executeViewSearch: (
    deps: FunctionHandlerDeps,
    input: import("@app/common/features/views/types").ExecuteViewSearchInput,
  ) => Promise<
    import("@app/common/features/views/types").ExecuteViewSearchOutput
  >;
  createJevEvaluator: (
    deps: ConstructorParameters<
      typeof import("../../typesafe/logic/jev-evaluation-logic").JevEvaluationLogic
    >[0],
  ) => Pick<
    import("../../typesafe/logic/jev-evaluation-logic").JevEvaluationLogic,
    "evaluate" | "hasApiKey" | "forBillingContext"
  >;
  createScopedPageInteractionsStorage: (
    deps: FunctionHandlerDeps,
    db: BackendDatabaseClient,
    executor: import("@app/common/features/page-interactions/storage").SearchRetrievalExecutor,
  ) => BackendStorageModules["pageInteractions"];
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

export type McpRuntimeWorkflow = {
  touchXSyncActivity: (userId: string) => Promise<void>;
  chargeUsageBalance: ContentBillingMethods["chargeUsageBalance"];
  discoverActions: (
    input: Pick<
      import("@app/common/features/agent-actions").DiscoverMemexActionsInput,
      "request" | "maxActions"
    >,
  ) => import("@app/common/features/agent-actions").MemexActionCard[];
  appOrigin: string;
  shareLinkOrigin: string;
  listActiveClientSourcesForUser(
    userId: string,
  ): Promise<McpOAuthClientSource[]>;
  ensureSharedLibraryEntryLink: typeof import("../../sharing/handlers/ensure-shared-library-entry-link").ensureSharedLibraryEntryLink;
  executeAction: (
    input: import("@app/common/features/agent-actions").ExecuteMemexActionInput,
    deps: FunctionHandlerDeps,
  ) => Promise<
    import("@app/common/features/agent-actions").ExecuteMemexActionOutput
  >;
  getFormattedYoutubeTranscript: (
    deps: FunctionHandlerDeps,
    ...params: Tail<
      Parameters<YoutubeTranscriptDataLogic["getFormattedYoutubeTranscript"]>
    >
  ) => ReturnType<YoutubeTranscriptDataLogic["getFormattedYoutubeTranscript"]>;
  getYoutubeTranscriptData: (
    deps: FunctionHandlerDeps,
    youtubeId: string,
    language?: string,
  ) => Promise<YoutubeContentEntity>;
  isFeatureEnabledForUser: typeof import("../../feature-flags/logic/feature-flags-logic").isFeatureEnabledForUser;
  listSharedLibraryEntryLinks: typeof import("../../sharing/handlers/list-shared-library-entry-links").listSharedLibraryEntryLinks;
  searchContentApi: import("../../search/logic/search-content-api-logic").SearchContentApiLogic["execute"];
  updateSharedLibraryEntryLinkPermission: typeof import("../../sharing/handlers/update-shared-library-entry-link-permission").updateSharedLibraryEntryLinkPermission;
};

export type { SocialSaveWorkflow };

export type XOwnKeysSync = Pick<
  ReturnType<FunctionHandlerDeps["xSyncWorkflow"]["createLogic"]>,
  "beforeOwnKeysChange" | "afterOwnKeysChange"
>;

type SaveBillingWorkflow = {
  assertCanStartSaveStep: ContentBillingMethods["assertCanStartSaveStep"];
  chargeUsageBalance: ContentBillingMethods["chargeUsageBalance"];
  getBaseSaveUsageListPriceMicros: typeof import("../../entitlements/utils/content-billing").getBaseSaveUsageListPriceMicros;
  getMaxBillablePdfPages: ContentBillingMethods["getMaxBillablePdfPages"];
  resolveLibrarySaveChargeMicros: ContentBillingMethods["resolveLibrarySaveChargeMicros"];
};

type SaveBatchLogic =
  import("../../page-interactions/logic/save-content-batch-logic").SaveContentBatchLogic;
type SaveContentPorts =
  import("../../page-interactions/utils/save-content-workflow-ports").SaveContentWorkflowPorts;

type AnnotationSave =
  import("../../page-interactions/logic/annotation-save-logic").AnnotationSaveLogic["saveAnnotationContentEntity"];
type UrlSave =
  import("../../page-interactions/logic/url-save-logic").UrlSaveLogic["saveContentUrl"];

type TranscriptionCandidates =
  typeof import("../../content-enrichment/utils/transcribe-media-url-candidates-with-billing").transcribeMediaUrlCandidatesWithBilling<
    Record<
      string,
      import("@app/common/features/transcript-display/types").TranscriptSegment[]
    >
  >;
export type TranscribeSavedContentMedia = (
  input: Omit<
    Parameters<TranscriptionCandidates>[0],
    "deps" | "transcriptionWorkflow"
  >,
) => ReturnType<TranscriptionCandidates>;

type PersistSavedContentMedia =
  import("../../page-interactions/logic/saved-content-media-logic").SavedContentMediaLogic["transcribeAndPersistContentMedia"];

export type PageInteractionsRuntimeWorkflow = {
  contentProcessing: ContentProcessingWorkflow;
  createJevEvaluator: (
    deps: ConstructorParameters<
      typeof import("../../typesafe/logic/jev-evaluation-logic").JevEvaluationLogic
    >[0],
  ) => Pick<
    import("../../typesafe/logic/jev-evaluation-logic").JevEvaluationLogic,
    "evaluate" | "forBillingContext"
  >;
  saveBilling: SaveBillingWorkflow;
  saveContentEntity: typeof import("../../page-interactions/logic/save-content-entity-logic").saveContentEntity;
  saveContentEntityFunction: typeof import("../../page-interactions/logic/save-content-entity-logic").saveContentEntityFunction;
  transcribeMediaUrlCandidatesWithBilling: typeof import("../../content-enrichment/utils/transcribe-media-url-candidates-with-billing").transcribeMediaUrlCandidatesWithBilling;

  transcribeAndPersistContentMedia: (
    params: Omit<
      Parameters<PersistSavedContentMedia>[0],
      "userId" | "transcribe"
    > & { deps: FunctionHandlerDeps },
  ) => ReturnType<PersistSavedContentMedia>;
  saveAnnotationContentEntity: (
    params: Omit<Parameters<AnnotationSave>[0], "userId" | "operations"> & {
      deps: FunctionHandlerDeps;
    },
  ) => ReturnType<AnnotationSave>;
  saveContentUrl: (
    params: Omit<Parameters<UrlSave>[0], "userId" | "operations"> & {
      deps: FunctionHandlerDeps;
      save: import("../../page-interactions/logic/url-save-logic").UrlSaveOperations["save"];
      fetchPublicUrlContent: SaveContentPorts["fetchPublicUrlContent"];
    },
  ) => ReturnType<UrlSave>;
  processQueuedSaveContentBulkImportItem: (
    params: Omit<
      Parameters<SaveBatchLogic["processQueuedSaveContentBulkImportItem"]>[0],
      "failStage" | "saveContentEntityWithProcessingRequest"
    > & {
      deps: FunctionHandlerDeps;
      saveContentEntityWithProcessingRequest: SaveContentPorts["saveContentEntityWithProcessingRequest"];
    },
  ) => ReturnType<SaveBatchLogic["processQueuedSaveContentBulkImportItem"]>;
  refreshSaveContentBulkImportParent: (params: {
    deps: FunctionHandlerDeps;
    parentRequestId: string;
  }) => Promise<void>;
  saveContentEntityBatch: (
    payload: Parameters<SaveBatchLogic["saveContentEntityBatch"]>[0],
    deps: FunctionHandlerDeps,
    save: SaveContentPorts["saveContentEntity"],
  ) => ReturnType<SaveBatchLogic["saveContentEntityBatch"]>;
  saveContentEntityReceipt: (
    payload: Parameters<SaveBatchLogic["saveContentEntityReceipt"]>[0],
    deps: FunctionHandlerDeps,
    save: SaveContentPorts["saveContentEntityWithProcessingRequest"],
  ) => ReturnType<SaveBatchLogic["saveContentEntityReceipt"]>;
  scheduleDirectIndexContentInvocation: (
    params: Omit<
      Parameters<
        import("../../page-interactions/logic/save-enrichment-logic").SaveEnrichmentLogic["scheduleDirectIndexContentInvocation"]
      >[0],
      "runtime"
    > & { deps: FunctionHandlerDeps },
  ) => void;
  scheduleEnrichContentInvocation: (
    params: Omit<
      Parameters<
        import("../../page-interactions/logic/save-enrichment-logic").SaveEnrichmentLogic["scheduleEnrichContentInvocation"]
      >[0],
      "runtime"
    > & { deps: FunctionHandlerDeps },
  ) => void;
  resolveUnsavedReferencesForSave: import("../../page-interactions/logic/referenced-content-save-logic").ReferencedContentSaveLogic["resolveUnsavedReferencesForSave"];
  saveQuotedLinkedInPostViaSaveFlow: import("../../page-interactions/logic/referenced-content-save-logic").ReferencedContentSaveLogic["saveQuotedLinkedInPostViaSaveFlow"];
  saveQuotedTweetViaSaveFlow: import("../../page-interactions/logic/referenced-content-save-logic").ReferencedContentSaveLogic["saveQuotedTweetViaSaveFlow"];
  normalizePdfViewerSelectorExternalIdForSave: import("../../page-interactions/logic/pdf-save-logic").PdfSaveLogic["normalizeSelectorExternalId"];
  uploadInlinePdfSourceForInitialization: import("../../page-interactions/logic/pdf-save-logic").PdfSaveLogic["uploadInlineSource"];
  resolveRequestedSaveTags: import("../../page-interactions/logic/save-tags-logic").SaveTagsLogic["resolveRequestedSaveTags"];
  readMemexV1HtmlFallback: import("../../page-interactions/logic/memex-v1-web-html-fallback-logic").MemexV1WebHtmlFallbackLogic["readForFailedFetch"];
  preparation: SaveContentPreparation;
  sharing: SaveContentSharing;
  pageRetrieval: PageContentRetrieval;
  urlSave: UrlSavePreparation;
  failureInbox: AsyncFailureInbox;
  enrichment: SaveContentEnrichment;
  mediaTranscriptionQueue: MediaTranscriptionQueue;
  getPdfViewerSource: import("../../page-interactions/logic/get-pdf-viewer-source-logic").GetPdfViewerSourceLogic["execute"];
  patchContentEntityMetadata: import("../../page-interactions/logic/patch-content-entity-metadata-logic").PatchContentEntityMetadataLogic["execute"];
  preparePdfSourceUpload: import("../../page-interactions/logic/prepare-pdf-source-upload-logic").PreparePdfSourceUploadLogic["execute"];
  saveContentByUrl: import("../../page-interactions/logic/save-content-by-url-logic").SaveContentByUrlLogic["execute"];
  saveUserLibraryEntry: import("../../page-interactions/logic/save-user-library-entry-logic").SaveUserLibraryEntryLogic["execute"];
  setAnnotationPrivate: import("../../page-interactions/logic/set-annotation-private-logic").SetAnnotationPrivateLogic["execute"];
  buildCanonicalChunkReferenceEntity: typeof import("../../search/indexing/shared/selector-chunks").buildCanonicalChunkReferenceEntity;
  buildRequiredSocialIdentitySearchChunks: typeof import("../../search/indexing/shared/social-identity-chunk-completeness").buildRequiredSocialIdentitySearchChunks;
  deleteSearchContentPoints: SearchContentIndexingOperation<"deleteSearchContentPoints">;
  hasRequiredSocialIdentitySearchChunks: typeof import("../../search/indexing/shared/social-identity-chunk-completeness").hasRequiredSocialIdentitySearchChunks;
  indexContent: typeof import("../../search/handlers/index-content").indexContent;
  listAvailableTags: typeof import("../../agent-actions/utils/tags").listAvailableTags;
  saveContentBatch: typeof import("../../page-interactions/logic/save-content-entity-logic").saveContentBatch;
  materializeCanonicalChunks: typeof import("../../search/indexing/shared/canonical-chunks").materializeCanonicalChunks;
  syncSearchContentUserIds: SearchContentIndexingOperation<"syncSearchContentUserIds">;
  signedStorageUrlConfig: {
    instanceOrigin: string | null;
    configuredPublicUrl: string | null;
  };
  deleteContentEntity: import("../../page-interactions/logic/delete-content-entity-logic").DeleteContentEntityLogic["execute"];
  fetchPdfProxy: import("../../page-interactions/logic/fetch-pdf-proxy-logic").FetchPdfProxyLogic["execute"];
  getContentEntities: import("../../page-interactions/logic/get-content-entities-logic").GetContentEntitiesLogic["execute"];
  getReferencesForContentId: import("../../page-interactions/logic/get-content-references-logic").GetContentReferencesLogic["getReferences"];
  getReferencedContentForContentId: import("../../page-interactions/logic/get-content-references-logic").GetContentReferencesLogic["getReferencedContent"];
  getPdfSearchSnippets: import("../../page-interactions/logic/get-pdf-search-snippets-logic").GetPdfSearchSnippetsLogic["execute"];
};

export type UserInitializationWorkflow = {
  initializeUser: (
    input: Omit<
      import("../../auth/utils/create-new-user").InitializeUserInput,
      "grantV1Subscriber"
    >,
  ) => ReturnType<
    typeof import("../../auth/utils/create-new-user").initializeUser
  >;
};

export type YoutubeSaveEnrichmentWorkflow = {
  getYoutubeChannelData: (
    channelId: string,
    deps: FunctionHandlerDeps,
  ) => Promise<YoutubeChannelContentEntity>;
  getYoutubeMetadataAndTranscriptForSave: (params: {
    deps: FunctionHandlerDeps;
    youtubeId: string;
    contentEntityId: string;
    currentEntity?: Partial<YoutubeVideoLikeContentEntity>;
    language?: string;
  }) => Promise<Partial<YoutubeContentEntity>>;
};

export type EnrichYoutubeContentPorts = {
  recordSummaryAiConnectionUnavailable: typeof import("~/features/content-processing/utils/processing-requests").recordSummaryAiConnectionUnavailable;
};

export type YoutubeTranscriptDataPorts = {
  uploadRemoteImageWithRailwayFallback: typeof import("~/features/content-enrichment/utils/remote-image-storage").uploadRemoteImageWithRailwayFallback;
  transcribeMediaUrlCandidatesWithBilling: typeof import("~/features/content-enrichment/utils/transcribe-media-url-candidates-with-billing").transcribeMediaUrlCandidatesWithBilling;
  isMissingCaptionError: (error: unknown) => boolean;
};

export type AiBillingWorkflow = {
  getRequestUserActionBillingContext: (params: {
    request: Request;
    userId: string;
    modelSelection?: AIModelSelection;
  }) => OpenRouterBillingContext;
  getContentProcessingBillingContext: (params: {
    processingJobId: string;
    userId?: string | null;
  }) => Extract<
    OpenRouterBillingContext,
    { billingScope: "content_entity_processing" }
  >;
};

export type ContentEnrichmentProcessingWorkflow = {
  recordSummaryAiConnectionUnavailable: typeof import("../../content-processing/utils/processing-requests").recordSummaryAiConnectionUnavailable;
};

export type ContentBillingWorkflow = ContentBillingMethods & {
  hasUsageBalanceToStartStep: typeof import("../../entitlements/utils/content-billing").hasUsageBalanceToStartStep;
  PROCESSING_INSUFFICIENT_CREDITS_MESSAGE: typeof import("../../entitlements/utils/content-billing").PROCESSING_INSUFFICIENT_CREDITS_MESSAGE;
  resolveBillingUserIdForEntity: typeof import("../../entitlements/utils/content-billing").resolveBillingUserIdForEntity;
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

export type AiRuntimeWorkflow = {
  executeProviderRuntimeTask: ProviderRuntimeTaskWorkflow["executeProviderRuntimeTask"];
};

export type BackendLogicProps<
  StorageKey extends keyof BackendStorageModules = never,
  ServiceKey extends keyof BackendServicesModules = never,
> = {
  storage: Pick<BackendStorageModules, StorageKey>;
  services: Pick<BackendServicesModules, ServiceKey>;
};

export type KindleClippingsWorkflow = {
  enrichBooks: (
    payload: EnrichKindleClippingsBooksInput,
    deps: FunctionHandlerDeps,
  ) => Promise<EnrichKindleClippingsBooksOutput>;
};

type UploadEnrichmentImage =
  typeof import("../../content-enrichment/utils/remote-image-storage").uploadRemoteImageWithRailwayFallback;

export type LinkedInUploadRemoteImage = (
  params: Omit<
    Parameters<UploadEnrichmentImage>[0],
    "deps" | "quality" | "maxDimension"
  >,
) => ReturnType<UploadEnrichmentImage>;

type TranscribeLinkedInCandidates =
  typeof import("../../content-enrichment/utils/transcribe-media-url-candidates-with-billing").transcribeMediaUrlCandidatesWithBilling<
    NonNullable<VideoMediaEntry["transcript"]>
  >;

export type LinkedInTranscribeMedia = (
  params: Omit<
    Parameters<TranscribeLinkedInCandidates>[0],
    "deps" | "transcriptionWorkflow"
  >,
) => ReturnType<TranscribeLinkedInCandidates>;

export type LinkedInWorkflow = {
  savePost: (params: {
    url: string;
    waitForIndexing?: boolean;
    deps: FunctionHandlerDeps;
  }) => Promise<LinkedInContentEntity>;
};

export type OnboardingWorkflow = {
  complete(
    userId: string,
  ): Promise<
    import("@app/common/features/onboarding/cloud-functions/types").CompleteOnboardingOutput
  >;
};

export interface NonStreamingChatRequest extends AIChatNonStreamingOptions {
  messages: Array<{ role: string; content: string | unknown[] }>;
  mode?: string;
}

export type OpenRouterKeyAction =
  { action: "save"; openRouterApiKey?: string } | { action: "remove" };

export type OpenRouterKeyChangeResult =
  | { settings: UserSettings }
  | {
      error: {
        message: string;
        errorCode: AiProviderGatewayErrorCode;
        status: number;
      };
    };

export type AiChatWorkflow = {
  requestNonStreaming: (params: {
    input: NonStreamingChatRequest;
    userId: string;
    modelSelection: AIModelSelection;
  }) => Promise<string>;
  fetchOpenRouterModels: (
    signal: AbortSignal,
  ) => Promise<OpenRouterModelSummary[]>;
};

export type ContentProcessingTriggerWorkflow = {
  recordFailure: (params: {
    requestId: string;
    stage: "auto_tagging" | "indexing";
    error: unknown;
  }) => Promise<void>;
};

// The function bundler finds each workflow by its property in this type.
export type FunctionHandlerDeps = {
  aiChatWorkflow: AiChatWorkflow;
  contentProcessingTriggerWorkflow: ContentProcessingTriggerWorkflow;
  contentSummaryWorkflow: ContentSummaryWorkflow;
  db: BackendDatabaseClient;
  storage: BackendStorageModules;
  services: BackendServicesModules;
  getServerTimestamp: () => number;
  getApiUrl: () => string;
  getPublishableKey?: () => string;
  request: Request;
  userId: string | null;
  /** Verified JWT claims for a signed-in user session, when resolved by the wrapper. */
  authClaims?: Record<string, unknown> | null;
  /**
   * True when the request authenticated with this function's internal
   * service token instead of as an end user. Billing exemptions carried in a
   * payload are only honoured for such requests.
   */
  isServiceRequest?: boolean;
  aiRuntimeWorkflow: AiRuntimeWorkflow;
  agentCreateUserWorkflow: EntitlementsFunctionWorkflowDeps["agentCreateUserWorkflow"];
  availablePlansWorkflow: EntitlementsFunctionWorkflowDeps["availablePlansWorkflow"];
  billingPortalWorkflow: EntitlementsFunctionWorkflowDeps["billingPortalWorkflow"];
  billingSummaryWorkflow: EntitlementsFunctionWorkflowDeps["billingSummaryWorkflow"];
  checkoutWorkflow: EntitlementsFunctionWorkflowDeps["checkoutWorkflow"];
  mobilePurchaseWorkflow: EntitlementsFunctionWorkflowDeps["mobilePurchaseWorkflow"];
  onboardingOfferWorkflow: EntitlementsFunctionWorkflowDeps["onboardingOfferWorkflow"];
  revenueCatWebhookWorkflow: EntitlementsFunctionWorkflowDeps["revenueCatWebhookWorkflow"];
  stripeWebhookWorkflow: EntitlementsFunctionWorkflowDeps["stripeWebhookWorkflow"];
  aiBillingWorkflow: AiBillingWorkflow;
  contentProcessingWorkflow: ContentEnrichmentProcessingWorkflow;
  contentBillingWorkflow: ContentBillingWorkflow;
  contentApiWorkflow: ContentApiWorkflow;
  memexServicesWorkflow: Pick<MemexServicesLogic, "connect" | "execute">;
  socialProfileAssetsWorkflow: SocialProfileAssetsWorkflow;
  mediaEnrichmentWorkflow: MediaEnrichmentWorkflow;
  bookEnrichmentWorkflow: BookEnrichmentWorkflow;
  createXOwnKeysSyncWorkflow: (deps: FunctionHandlerDeps) => XOwnKeysSync;
  modelBillingWorkflow: Pick<
    AiBillingLogic,
    | "getModelCreditBalance"
    | "getModelCreditActivity"
    | "setOpenRouterCredential"
    | "deleteOpenRouterCredential"
    | "getOpenRouterCredentialStatus"
    | "manageOpenRouterKey"
  >;
  aiProviderGatewayWorkflow: Pick<AiProviderGatewayLogic, "dispatch">;
  aiModelCatalogWorkflow: Pick<
    AIModelCatalogLogic,
    "refreshOpenRouterModelCatalog"
  >;
  annotationEnrichmentWorkflow: Pick<AnnotationEnrichmentLogic, "enrich">;
  blogWebhookWorkflow: {
    logic: Pick<BlogLogic, "publishArticles">;
    key: string;
  };
  xSyncWorkflow: ReturnType<
    typeof import("../live/workflows").createXSyncWorkflow
  >;
  contentEnrichmentTiming: ContentEnrichmentTiming;
  contentEnrichmentWorkflow: ContentEnrichmentWorkflow;
  imageAnalysisWorkflow: ImageAnalysisWorkflow;
  imageProxyWorkflow: ImageProxyWorkflow;
  prepareImageUploadWorkflow: PrepareImageUploadWorkflow;
  uploadImageWorkflow: UploadImageWorkflow;
  kindleClippingsWorkflow: KindleClippingsWorkflow;
  linkedInWorkflow: LinkedInWorkflow;
  mcpRuntimeWorkflow: McpRuntimeWorkflow;
  mediaTranscriptionTimingLogs: boolean;
  onboardingWorkflow: OnboardingWorkflow;
  pageInteractionsRuntimeWorkflow: PageInteractionsRuntimeWorkflow;
  searchRuntimeWorkflow: SearchRuntimeWorkflow;
  railwayDeploymentWebhookWorkflow: RailwayDeploymentWebhookWorkflow;
  redditMediaWorkflow: RedditMediaWorkflow;
  pdfEmbeddingsWorkflow: import("../../search/logic/process-pdf-embeddings-logic").ProcessPdfEmbeddingsLogic["execute"];
  streamSearchWorkflow: import("../../search/logic/stream-search-logic").StreamSearchLogic["execute"];
  searchWorkflow: SearchWorkflow;
  sharingRuntimeWorkflow: SharingRuntimeWorkflow;
  socialSaveWorkflow: SocialSaveWorkflow;
  userInitializationWorkflow: UserInitializationWorkflow;
  usersWorkflow: UsersWorkflow;
  videoSummaryWorkflow: VideoSummaryWorkflow;
  twitterWorkflow: TwitterWorkflow;
  youtubeSaveEnrichmentWorkflow: YoutubeSaveEnrichmentWorkflow;
  youtubeTranscriptWorkflow: YoutubeTranscriptWorkflow;
  sharingAccessWorkflow: SharingAccessWorkflow;
  twitterBotWorkflow: TwitterBotWorkflow;
  tiktokEnrichmentWorkflow: TiktokEnrichmentWorkflow;
  tiktokSaveWorkflow: TiktokSaveWorkflow;
  transcriptionWorkflow: TranscriptionWorkflow;
  transcriptionsWorkflow: TranscriptionsWorkflow;
  viewReadAccessWorkflow: ViewReadAccessWorkflow;
  viewsWorkflow: ViewsWorkflow;
  voiceInputWorkflow: VoiceInputWorkflow;
  fixtureBundleId?: string | null;
  invokeFunction?: <Name extends CloudFunctionName>(
    name: Name,
    input: CloudFunctionMap[Name]["input"],
  ) => Promise<CloudFunctionMap[Name]["output"]>;
  invokeRegisteredFunction?: (
    name: string,
    input: Record<string, unknown>,
    options?: {
      userId?: string | null;
    },
  ) => Promise<unknown>;
  backgroundTaskTracker?: BackgroundFunctionTaskTracker;
};

export type BackendLogicDeps = Pick<
  FunctionHandlerDeps,
  "db" | "services" | "storage" | "getServerTimestamp"
>;
export type SearchLogicDeps = BackendLogicDeps & BackendWorkflows;
export type SearchRequest = Pick<
  FunctionHandlerDeps,
  | "request"
  | "userId"
  | "authClaims"
  | "getApiUrl"
  | "getPublishableKey"
  | "isServiceRequest"
  | "fixtureBundleId"
  | "invokeFunction"
  | "invokeRegisteredFunction"
  | "backgroundTaskTracker"
>;

export type FunctionRequestContext = Pick<
  FunctionHandlerDeps,
  | "getApiUrl"
  | "getPublishableKey"
  | "request"
  | "userId"
  | "authClaims"
  | "isServiceRequest"
  | "fixtureBundleId"
  | "invokeFunction"
  | "invokeRegisteredFunction"
  | "backgroundTaskTracker"
>;

export type FunctionHandler<Input = unknown, Output = unknown> = (
  input: Input,
  deps: FunctionHandlerDeps,
) => Promise<Output | Response>;
