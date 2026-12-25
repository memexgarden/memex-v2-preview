import type { Effect } from "effect";
import type { EntitlementsFunctionWorkflowDeps } from "./entitlements-workflow-types";
import type {
  ContentBillingWorkflow as ContentBillingMethods,
  ContentBillingOperations,
  PROCESSING_INSUFFICIENT_CREDITS_MESSAGE,
} from "../../entitlements/types";
import type {
  EnrichKindleClippingsBooksInput,
  EnrichKindleClippingsBooksOutput,
} from "@app/common/features/kindle-clippings/types";
import type {
  BookEnrichmentWorkflow,
  ContentEnrichmentProcessingWorkflow,
  ContentEnrichmentWorkflow,
  ContentSummaryWorkflow,
  MediaEnrichmentWorkflow,
  SocialProfileAssetsWorkflow,
  VideoSummaryWorkflow,
} from "./content-enrichment-workflow-types";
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
import type { UsersWorkflow } from "../../users/types";
import type { BackendServicesModules, BackendStorageModules } from "../types";
import type { BackendDatabaseClient } from "../database/database";
import type {
  AIModelSelection,
  AiProviderGatewayErrorCode,
} from "@app/common/features/entitlements/types";
import type { UserSettings } from "@app/common/features/users/types";
import type {
  AIChatNonStreamingOptions,
  OpenRouterModelSummary,
} from "@app/common/features/ai-chat/types";
import type { OpenRouterBillingContext } from "../../open-router/types";
import type { ProviderRuntimeTaskWorkflow } from "../../ai-runtime/types";
import type { RailwayDeploymentWebhookWorkflow } from "../../railway-monitoring/types";
import type { RedditMediaWorkflow } from "../../reddit/types";
import type { SocialSaveWorkflow } from "./social-save-workflow";
import type { McpRuntimeWorkflow } from "./mcp-runtime-workflow-types";
import type { PageInteractionsRuntimeWorkflow } from "./page-interactions-workflow-types";
import type {
  SearchRuntimeWorkflow,
  SearchWorkflow,
} from "./search-workflow-types";
import type { ContentApiWorkflow } from "../../content-api/types";
import type { RequestLogicWorkflows } from "./request-logic-types";
import type { BackendWorkflows } from "../live/types";
import type { TwitterBotWorkflow } from "../../twitter-bot/types";
import type {
  ContentEnrichmentTiming,
  RemoteImageOperations,
  MediaCandidateOperations,
  MediaCandidateTranscriptionParams,
  MediaCandidateTranscriptionResult,
} from "../../content-enrichment/types";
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
import type {
  SharingAccessWorkflow,
  SharedInviteOperations,
  PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE,
  SharedResourceInviteSender,
} from "../../sharing/types";
import type {
  AiBillingLogicInterface,
  AiProviderGatewayLogicInterface,
} from "../../ai-billing/types";
import type { AIModelCatalogLogicInterface } from "../../ai-model-catalog/types";
import type { AnnotationEnrichmentLogicInterface } from "../../annotations/types";
import type { MemexServicesLogicInterface } from "../../memex-services/types";
import type { SaveContentOperations } from "../../page-interactions/logic/types";
import type {
  SearchContentApiLogicInterface,
  ProcessPdfEmbeddingsLogicInterface,
  StreamSearchLogicInterface,
} from "../../search/logic/types";
import type {
  InitializeUserInput,
  UserInitializationOperations,
} from "../../auth/types";
import type { ContentProcessingOperations } from "../../content-processing/types";
import type { CompleteOnboardingOutput } from "@app/common/features/onboarding/handlers/types";

import type { FunctionHandlerReturn } from "./handler-effect";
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

// Only save-content-entity-logic.ts still imports this type from here. Remove
// this line when the split of that file updates its import.
export type { PageInteractionsRuntimeWorkflow } from "./page-interactions-workflow-types";

export type SharingRuntimeWorkflow = {
  getInviteRedirectBaseUrl: () => string;
  normalizeInviteEmails: SharedInviteOperations["normalizeInviteEmails"];
  publicSharedResourceContributeGrantRole: typeof PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE;
  sendSharedResourceInvites: (
    params: Parameters<
      SharedResourceInviteSender["sendSharedResourceInvites"]
    >[0] & {
      deps: FunctionHandlerDeps;
    },
  ) => Promise<void>;
  saveContentEntity: SaveContentOperations["saveContentEntity"];
  searchContentApi: SearchContentApiLogicInterface["execute"];
};

export type { SocialSaveWorkflow };

export type XOwnKeysSync = Pick<
  ReturnType<FunctionHandlerDeps["xSyncWorkflow"]["createLogic"]>,
  "beforeOwnKeysChange" | "afterOwnKeysChange"
>;

export type UserInitializationWorkflow = {
  initializeUser: (
    input: Omit<InitializeUserInput, "grantV1Subscriber">,
  ) => ReturnType<UserInitializationOperations["initializeUser"]>;
};

export type YoutubeSaveEnrichmentWorkflow = {
  getYoutubeChannelData: (
    channelId: string,
    deps: FunctionHandlerDeps,
  ) => Effect.Effect<YoutubeChannelContentEntity, unknown>;
  getYoutubeMetadataAndTranscriptForSave: (params: {
    deps: FunctionHandlerDeps;
    youtubeId: string;
    contentEntityId: string;
    currentEntity?: Partial<YoutubeVideoLikeContentEntity>;
    language?: string;
  }) => Effect.Effect<Partial<YoutubeContentEntity>, unknown>;
};

export type EnrichYoutubeContentPorts = {
  recordSummaryAiConnectionUnavailable: ContentProcessingOperations["recordSummaryAiConnectionUnavailable"];
};

export type YoutubeTranscriptDataPorts = {
  uploadRemoteImageWithRailwayFallback: RemoteImageOperations["uploadRemoteImageWithRailwayFallback"];
  transcribeMediaUrlCandidatesWithBilling: MediaCandidateOperations["transcribeMediaUrlCandidatesWithBilling"];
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

export type ContentBillingWorkflow = ContentBillingMethods & {
  hasUsageBalanceToStartStep: ContentBillingOperations["hasUsageBalanceToStartStep"];
  PROCESSING_INSUFFICIENT_CREDITS_MESSAGE: typeof PROCESSING_INSUFFICIENT_CREDITS_MESSAGE;
  resolveBillingUserIdForEntity: ContentBillingOperations["resolveBillingUserIdForEntity"];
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
  RemoteImageOperations["uploadRemoteImageWithRailwayFallback"];

export type LinkedInUploadRemoteImage = (
  params: Omit<
    Parameters<UploadEnrichmentImage>[0],
    "deps" | "quality" | "maxDimension"
  >,
) => ReturnType<UploadEnrichmentImage>;

type LinkedInTranscript = NonNullable<VideoMediaEntry["transcript"]>;

export type LinkedInTranscribeMedia = (
  params: Omit<
    MediaCandidateTranscriptionParams<LinkedInTranscript>,
    "deps" | "transcriptionWorkflow"
  > & { signal?: AbortSignal },
) => Promise<MediaCandidateTranscriptionResult<LinkedInTranscript>>;

export type LinkedInWorkflow = {
  savePost: (params: {
    url: string;
    waitForIndexing?: boolean;
    deps: FunctionHandlerDeps;
  }) => Promise<LinkedInContentEntity>;
};

export type OnboardingWorkflow = {
  complete(userId: string): Effect.Effect<CompleteOnboardingOutput, unknown>;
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
    signal: AbortSignal;
  }) => Effect.Effect<string, unknown>;
  fetchOpenRouterModels: () => Effect.Effect<OpenRouterModelSummary[], unknown>;
};

export type ContentProcessingTriggerWorkflow = {
  recordFailure: (params: {
    requestId: string;
    stage: "auto_tagging" | "indexing";
    error: unknown;
  }) => Effect.Effect<void, unknown>;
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
  memexServicesWorkflow: Pick<
    MemexServicesLogicInterface,
    "connect" | "execute"
  >;
  socialProfileAssetsWorkflow: SocialProfileAssetsWorkflow;
  mediaEnrichmentWorkflow: MediaEnrichmentWorkflow;
  bookEnrichmentWorkflow: BookEnrichmentWorkflow;
  createXOwnKeysSyncWorkflow: (deps: FunctionHandlerDeps) => XOwnKeysSync;
  modelBillingWorkflow: Pick<
    AiBillingLogicInterface,
    | "getModelCreditBalance"
    | "getModelCreditActivity"
    | "setOpenRouterCredential"
    | "deleteOpenRouterCredential"
    | "getOpenRouterCredentialStatus"
    | "manageOpenRouterKey"
  >;
  aiProviderGatewayWorkflow: Pick<AiProviderGatewayLogicInterface, "dispatch">;
  aiModelCatalogWorkflow: Pick<
    AIModelCatalogLogicInterface,
    "requestRefresh" | "refreshCatalogs" | "requestClassRefresh"
  >;
  annotationEnrichmentWorkflow: Pick<
    AnnotationEnrichmentLogicInterface,
    "enrich"
  >;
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
  pdfEmbeddingsWorkflow: ProcessPdfEmbeddingsLogicInterface["execute"];
  streamSearchWorkflow: StreamSearchLogicInterface["execute"];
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
  agentActionsWorkflow: RequestLogicWorkflows["agentActionsWorkflow"];
  agentReferenceContextWorkflow: RequestLogicWorkflows["agentReferenceContextWorkflow"];
  agentRuntimeActionsWorkflow: RequestLogicWorkflows["agentRuntimeActionsWorkflow"];
  authWorkflow: RequestLogicWorkflows["authWorkflow"];
  autoTaggingRulesWorkflow: RequestLogicWorkflows["autoTaggingRulesWorkflow"];
  autoTaggingWorkflow: RequestLogicWorkflows["autoTaggingWorkflow"];
  contentEnrichmentRequestWorkflow: RequestLogicWorkflows["contentEnrichmentRequestWorkflow"];
  contentProcessingRecoveryWorkflow: RequestLogicWorkflows["contentProcessingRecoveryWorkflow"];
  contentNoteWorkflow: RequestLogicWorkflows["contentNoteWorkflow"];
  currentUserSettingsWorkflow: RequestLogicWorkflows["currentUserSettingsWorkflow"];
  emojiDataWorkflow: RequestLogicWorkflows["emojiDataWorkflow"];
  faviconWorkflow: RequestLogicWorkflows["faviconWorkflow"];
  mcpServerWorkflow: RequestLogicWorkflows["mcpServerWorkflow"];
  namedEntityFilterOptionsWorkflow: RequestLogicWorkflows["namedEntityFilterOptionsWorkflow"];
  offscreenOAuthWorkflow: RequestLogicWorkflows["offscreenOAuthWorkflow"];
  publicImageWorkflow: RequestLogicWorkflows["publicImageWorkflow"];
  savedContentByUrlWorkflow: RequestLogicWorkflows["savedContentByUrlWorkflow"];
  sharedInviteClaimWorkflow: RequestLogicWorkflows["sharedInviteClaimWorkflow"];
  sharingWorkflow: RequestLogicWorkflows["sharingWorkflow"];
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
      /** Releases a nested read. Accepted writes and workers ignore it. */
      signal?: AbortSignal;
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
) => FunctionHandlerReturn<Output>;
