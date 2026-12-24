import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  AssemblyAIServiceInterface,
  CloudFunctionServiceInterface,
  EdgeRuntimeServiceInterface,
  WorkOwnershipServiceInterface,
  SafeOutboundRequestServiceInterface,
} from "./services/types";
import type { XCredentialSetupServiceInterface } from "../twitter/services/types";
import type {
  OpenRouterChatServiceInterface,
  OpenRouterEmbeddingServiceInterface,
  OpenRouterServiceInterface,
} from "../open-router/types";
import type { TypeSafeServiceInterface } from "../typesafe/services/types";
import type {
  TwitterServiceInterface,
  XOwnKeysServiceInterface,
} from "../twitter/types";
import type { FacebookServiceInterface } from "../facebook/types";
import type { InstagramServiceInterface } from "../instagram/types";
import type { TiktokServiceInterface } from "../tiktok/types";
import type { RumbleServiceInterface } from "../rumble/types";
import type {
  StripeServiceInterface,
  RevenueCatServiceInterface,
} from "../entitlements/services/types";
import type { YoutubeServiceInterface } from "../youtube/services/types";
import type {
  YoutubeChannelServiceInterface,
  YoutubeTranscriptServiceInterface,
} from "../youtube/types";
import type { ScraperServiceInterface } from "../scrapers/types";
import type { AirtableServiceInterface } from "../airtable/types";
import type { RedditServiceInterface } from "../reddit/types";
import type {
  SocialServiceInterface,
  SocialStorageInterface,
} from "../social/types";
import type {
  ImagesServiceInterface,
  RemoteImageServiceInterface,
} from "../images/services/types";
import type { UsersServiceInterface } from "../users/services/types";
import type {
  PageInteractionsServiceInterface,
  MediaTranscriptionRunnerServiceInterface,
  SaveContentBulkImportRunnerServiceInterface,
} from "../page-interactions/services/types";
import type { MediaTranscriptionServiceInterface } from "../media-transcription/types";
import type { TwitterBotServiceInterface } from "../twitter-bot/services/types";
import type { SharingInviteServiceInterface } from "../sharing/services/types";
import type { BooksServiceInterface } from "../books/types";
import type { PdfIngestionRunnerServiceInterface } from "../pdf-ingestion/types";
import type { AutoTaggingBackfillRunnerServiceInterface } from "../auto-tagging/types";
import type { ProviderRuntimeServiceInterface } from "@app/common/features/ai-runtime/types";
import type { BlogServiceInterface } from "../blog/types";
import type { KindleClippingsServiceInterface } from "../kindle-clippings/types";
import type { LinkedInServiceInterface } from "../linkedIn/types";
import type { CryptoServiceInterface } from "@app/common/features/core/services/types";
import type { BackendSentryServiceInterface } from "../error-handling/types";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { UsersStorage } from "@app/common/features/users/storage/users-storage";
import type { FaviconStorage as FaviconFetcherStorage } from "@app/common/features/favicons/storage/favicon-storage";
import type { BlogStorage } from "@app/common/features/blog/storage/blog-storage";
import type { MediaTranscriptionStorage } from "@app/common/features/media-transcription/storage/media-transcription-storage";
import type { QueryTrackingStorageInterface } from "../query-tracking/storage/types";
import type { OpenRouterCredentialStore } from "@app/common/features/entitlements/utils/open-router-credentials";
import type { AnnotationsStorageInterface } from "../annotations/types";
import type { UsersStorageInterface } from "../users/storage/types";
import type {
  TwitterStorageInterface,
  XDeveloperCredentialStorageInterface,
} from "../twitter/storage/types";
import type { McpActiveClientStorage } from "../mcp-server/types";
import type { TwitterBotStorageInterface } from "../twitter-bot/storage/types";
import type { EntitlementsAiBillingStorage } from "../entitlements/types";
import type { AiBillingStorageInterface } from "../ai-billing/storage/types";
import type { AIChatStorageInterface } from "@app/common/features/ai-chat/types";
import type { TagPickerStorage } from "@app/common/features/tag-picker/storage/tag-picker-storage";
import type { ContentBodyStorageInterface } from "../content-bodies/types";
import type { FeaturebaseServiceInterface } from "../featurebase/services/types";
import type { SearchServiceInterface } from "../search/services/types";
import type { ContentEmbeddingConcurrency } from "../search/types";
import type {
  AuthServiceInterface,
  AuthAdminServiceInterface,
} from "../auth/services/types";
import type { ContentEnrichmentServiceInterface } from "../content-enrichment/services/types";
import type { XaiSpeechToTextServiceInterface } from "../xai/services/types";
import type { EmojiDataServiceInterface } from "../emoji-data/services/types";
import type { MemexV1StoredWebHtmlServiceInterface } from "../memex-v1-migration/types";
import type {
  NamedEntitiesStorageInterface,
  NamedEntityIndexingStorageInterface,
  QdrantNamedEntitiesStorageInterface,
} from "../named-entities/storage/types";
import type { RedditStorageInterface } from "../reddit/storage/types";
import type { ImagesStorageInterface } from "../images/storage/types";
import type { AuthStorageInterface } from "../auth/storage/types";
import type { ContentEnrichmentStorageInterface } from "../content-enrichment/storage/types";
import type { ContentProcessingStorageInterface } from "../content-processing/storage/types";
import type { McpServerStorageInterface } from "../mcp-server/storage/types";
import type { XSyncStorageInterface } from "../x-sync/storage/types";
import type {
  PageInteractionsObjectStorageInterface,
  PageInteractionsStorageInterface,
} from "../page-interactions/storage/types";
import type { NamedEntityIndexingRunnerServiceInterface } from "../named-entities/types";
import type { SharingStorageInterface } from "../sharing/storage/types";
import type { ElevenLabsCredentialStorageInterface } from "../transcription/storage/types";
import type { ViewsStorageInterface } from "../views/storage/types";
import type { BookStorageInterface } from "../books/storage/types";
import type {
  ChatThreadIndexingStorageInterface,
  SearchStorageInterface,
  QdrantSearchStorageInterface,
  SearchViewKeywordsStorageInterface,
  QdrantSearchSyncStorageInterface,
} from "../search/storage/types";
import type { AIModelCatalogStorageInterface } from "../ai-model-catalog/storage/types";
import type { FacebookStorageInterface } from "../facebook/storage/types";
import type { InstagramStorageInterface } from "../instagram/storage/types";
import type { LinkedInStorageInterface } from "../linkedIn/storage/types";
import type { YoutubeStorageInterface } from "../youtube/storage/types";
import type { TiktokStorageInterface } from "../tiktok/storage/types";
import type { EntitlementsStorageInterface } from "../entitlements/storage/types";
import type { AutoTaggingStorageInterface } from "../auto-tagging/storage/types";
import type { ContentFetchStorageInterface } from "../content-api/storage/types";
import type { SettingsStorageInterface } from "../settings/storage/types";
import type { MemexServicesStorageInterface } from "../memex-services/storage/types";
import type { FaviconDiscoveryServiceInterface } from "@app/common/features/favicons/services/types";

interface CoreServices {
  logger: LoggerServiceInterface;
}

export interface BackendServicesModules extends CoreServices {
  runtimeConfig: RuntimeConfig;
  edgeRuntime: EdgeRuntimeServiceInterface;
  contentEmbeddingConcurrency: ContentEmbeddingConcurrency;
  workOwnership: WorkOwnershipServiceInterface;
  crypto: CryptoServiceInterface;
  backendSentry: BackendSentryServiceInterface;
  xCredentialSetup: XCredentialSetupServiceInterface;
  social: SocialServiceInterface;
  images: ImagesServiceInterface;
  search: SearchServiceInterface;
  auth: AuthServiceInterface;
  authAdmin: AuthAdminServiceInterface;
  contentEnrichment: ContentEnrichmentServiceInterface;
  users: UsersServiceInterface;
  pageInteractions: PageInteractionsServiceInterface;
  memexV1Source: MemexV1StoredWebHtmlServiceInterface;
  cloudFunctions: CloudFunctionServiceInterface;
  linkedIn: LinkedInServiceInterface;
  safeOutboundRequests: SafeOutboundRequestServiceInterface;
  remoteImages: RemoteImageServiceInterface;
  blog: BlogServiceInterface;
  kindleClippings: KindleClippingsServiceInterface;
  emojiData: EmojiDataServiceInterface;
  faviconDiscovery: FaviconDiscoveryServiceInterface;
  openRouter: OpenRouterServiceInterface;
  openRouterChat: OpenRouterChatServiceInterface;
  openRouterEmbeddings: OpenRouterEmbeddingServiceInterface;
  typeSafe: TypeSafeServiceInterface;
  youtubeTranscripts: YoutubeTranscriptServiceInterface;
  youtubeChannels: YoutubeChannelServiceInterface;
  youtube: YoutubeServiceInterface;
  twitter: TwitterServiceInterface;
  xOwnKeys: XOwnKeysServiceInterface;
  facebook: FacebookServiceInterface;
  instagram: InstagramServiceInterface;
  tiktok: TiktokServiceInterface;
  rumble: RumbleServiceInterface;
  reddit: RedditServiceInterface;
  stripe: StripeServiceInterface;
  revenueCat: RevenueCatServiceInterface;
  scrapers: ScraperServiceInterface;
  airtable: AirtableServiceInterface;
  featurebase: FeaturebaseServiceInterface;
  assemblyAI: AssemblyAIServiceInterface;
  mediaTranscription: MediaTranscriptionServiceInterface;
  xaiSpeechToText: XaiSpeechToTextServiceInterface;
  twitterBot: TwitterBotServiceInterface;
  sharingInvites: SharingInviteServiceInterface;
  books: BooksServiceInterface;
  pdfIngestionRunner: PdfIngestionRunnerServiceInterface;
  autoTaggingBackfillRunner: AutoTaggingBackfillRunnerServiceInterface;
  saveContentBulkImportRunner: SaveContentBulkImportRunnerServiceInterface;
  mediaTranscriptionRunner: MediaTranscriptionRunnerServiceInterface;
  namedEntityIndexingRunner: NamedEntityIndexingRunnerServiceInterface;
  providerRuntime?: ProviderRuntimeServiceInterface;
}

export interface BackendStorageModules {
  annotations: AnnotationsStorageInterface;
  queryTracking: QueryTrackingStorageInterface;
  user: UsersStorage;
  faviconFetcher: FaviconFetcherStorage;
  blog: BlogStorage;
  mediaTranscriptions: MediaTranscriptionStorage;
  pageInteractions: PageInteractionsStorageInterface;
  pageInteractionObjects: PageInteractionsObjectStorageInterface;
  contentBodies: ContentBodyStorageInterface;
  contentFetches: ContentFetchStorageInterface;
  sharing: SharingStorageInterface;
  views?: ViewsStorageInterface;
  books: BookStorageInterface;
  facebook: FacebookStorageInterface;
  instagram: InstagramStorageInterface;
  linkedIn: LinkedInStorageInterface;
  youtube: YoutubeStorageInterface;
  reddit: RedditStorageInterface;
  tiktok: TiktokStorageInterface;
  entitlements: EntitlementsStorageInterface;
  elevenLabsCredentials: ElevenLabsCredentialStorageInterface;
  social: SocialStorageInterface;
  images: ImagesStorageInterface;
  auth: AuthStorageInterface;
  contentEnrichment: ContentEnrichmentStorageInterface;
  users: UsersStorageInterface;
  twitter: TwitterStorageInterface;
  twitterCredentials: XDeveloperCredentialStorageInterface;
  contentProcessing: ContentProcessingStorageInterface;
  mcpServer: McpServerStorageInterface & McpActiveClientStorage;
  memexServices: MemexServicesStorageInterface;
  settings: SettingsStorageInterface;
  namedEntities: NamedEntitiesStorageInterface;
  namedEntitiesIndexing: NamedEntityIndexingStorageInterface;
  namedEntitiesQdrant?: QdrantNamedEntitiesStorageInterface;
  twitterBot: TwitterBotStorageInterface;
  autoTagging: AutoTaggingStorageInterface;
  aiBilling: AiBillingStorageInterface & EntitlementsAiBillingStorage;
  aiModelCatalog: AIModelCatalogStorageInterface;
  openRouterCredentials: OpenRouterCredentialStore;
  xSync: XSyncStorageInterface;
  search: SearchStorageInterface;
  chatThreadIndexing: ChatThreadIndexingStorageInterface;
  searchViewKeywords: SearchViewKeywordsStorageInterface;
  searchQdrant?: QdrantSearchStorageInterface;
  searchQdrantSync?: QdrantSearchSyncStorageInterface;
  tagPicker: TagPickerStorage;
  aiChat: Pick<
    AIChatStorageInterface,
    | "persistThreadState"
    | "persistThreadMessages"
    | "getThreads"
    | "mapSearchResultsToThreadHistory"
    | "getReferencingThreadIds"
    | "getThreadEntityForUser"
    | "getThreadReferencesForUser"
    | "getThreadSummarySelectorIds"
    | "deleteUserLibraryLinksForContentIds"
    | "deleteRelationshipsBySourceIds"
    | "deleteRelationshipsByTargetIds"
    | "deleteSummarySelectors"
    | "deleteThreadEntity"
  >;
}
