import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  AssemblyAIServiceInterface,
  CloudFunctionServiceInterface,
  EdgeRuntimeServiceInterface,
  SafeOutboundRequestServiceInterface,
} from "./services/types";
import type { XCredentialSetupServiceInterface } from "../twitter/services/types";
import type {
  OpenRouterChatServiceInterface,
  OpenRouterEmbeddingServiceInterface,
  OpenRouterServiceInterface,
} from "../open-router/types";
import type { TypeSafeServiceInterface } from "../typesafe/services/types";
import type { TwitterServiceInterface } from "../twitter/types";
import type { XOwnKeysServiceInterface } from "../twitter/types";
import type { FacebookServiceInterface } from "../facebook/types";
import type { InstagramServiceInterface } from "../instagram/types";
import type { TiktokServiceInterface } from "../tiktok/types";
import type { RumbleServiceInterface } from "../rumble/types";
import type { StripeServiceInterface } from "../entitlements/services/types";
import type { RevenueCatServiceInterface } from "../entitlements/utils/revenuecat";
import type { YoutubeServiceInterface } from "../youtube/services/types";
import type {
  YoutubeChannelServiceInterface,
  YoutubeTranscriptServiceInterface,
} from "../youtube/types";
import type { ScraperServiceInterface } from "../scrapers/types";
import type { AirtableServiceInterface } from "../airtable/types";
import type { FeaturebaseServiceInterface } from "../featurebase/services/featurebase-service";
import type { RedditServiceInterface } from "../reddit/types";
import type { SocialServiceInterface } from "../social/types";
import type { ImagesServiceInterface } from "../images/services/types";
import type { SearchServiceInterface } from "../search/services/postgrest-search-service";
import type { ContentEmbeddingConcurrency } from "../search/utils/content-embedding-concurrency";
import type { AuthServiceInterface } from "../auth/services/auth-service";
import type { AuthAdminServiceInterface } from "../auth/services/auth-admin-service";
import type { ContentEnrichmentServiceInterface } from "../content-enrichment/services/content-enrichment-service";
import type { UsersServiceInterface } from "../users/services/types";
import type { PageInteractionsServiceInterface } from "../page-interactions/services/types";
import type { MediaTranscriptionServiceInterface } from "../media-transcription/types";
import type { XaiSpeechToTextServiceInterface } from "../xai/services/xai-speech-to-text-service";
import type { TwitterBotServiceInterface } from "../twitter-bot/services/types";
import type { SharingInviteServiceInterface } from "../sharing/services/types";
import type { BooksServiceInterface } from "../books/types";
import type { PdfIngestionRunnerServiceInterface } from "../pdf-ingestion/types";
import type { AutoTaggingBackfillRunnerServiceInterface } from "../auto-tagging/types";
import type {
  MediaTranscriptionRunnerServiceInterface,
  SaveContentBulkImportRunnerServiceInterface,
} from "../page-interactions/services/types";
import type { ProviderRuntimeServiceInterface } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import type { EmojiDataServiceInterface } from "../emoji-data/services/emoji-data-service";
import type { BlogServiceInterface } from "../blog/types";
import type { KindleClippingsServiceInterface } from "../kindle-clippings/types";
import type { LinkedInServiceInterface } from "../linkedIn/types";
import type { RemoteImageServiceInterface } from "../images/services/remote-image-service";
import type { CryptoServiceInterface } from "@app/common/services/crypto";
import type { BackendSentryServiceInterface } from "../error-handling/types";
import type { RuntimeConfig } from "@app/common/services/runtime-config";
import type { MemexV1StoredWebHtmlServiceInterface } from "../memex-v1-migration/utils/source";
import type { XSyncStorage } from "../x-sync/storage/x-sync-storage";
import type { UsersStorage } from "@app/common/features/users/storage";
import type { FaviconStorage as FaviconFetcherStorage } from "@app/common/features/favicons/storage";
import type { BlogStorage } from "@app/common/features/blog/storage";
import type { MediaTranscriptionStorage } from "@app/common/features/media-transcription/storage";
import type { PageInteractionsStorage } from "../page-interactions/storage/page-interactions-storage";
import type { PageInteractionsObjectStorage } from "../page-interactions/storage/page-interactions-object-storage";
import type { SharingStorage } from "../sharing/storage/sharing-storage";
import type { ElevenLabsCredentialStorage } from "../transcription/storage/eleven-labs-credential-storage";
import type { ViewsStorage } from "../views/storage/views-storage";
import type { BookStorage } from "../books/storage/book-storage";
import type { ChatThreadIndexingStorage } from "../search/storage/chat-thread-indexing-storage";
import type { SearchStorage } from "../search/storage/search-storage";
import type { QdrantSearchStorage } from "../search/storage/qdrant-search-storage";
import type { SearchViewKeywordsStorage } from "../search/storage/search-view-keywords-storage";
import type { QdrantSearchSyncStorage } from "../search/storage/qdrant-search-sync-storage";
import type { QueryTrackingStorage } from "../query-tracking/storage/query-tracking-storage";
import type { AIModelCatalogStorage } from "../ai-model-catalog/storage/ai-model-catalog-storage";
import type { OpenRouterCredentialStore } from "@app/common/features/entitlements/open-router-credentials";
import type { AnnotationsStorageInterface } from "../annotations/types";
import type { FacebookStorage } from "../facebook/storage/facebook-storage";
import type { InstagramStorage } from "../instagram/storage/instagram-storage";
import type { LinkedInStorage } from "../linkedIn/storage/linkedin-storage";
import type { YoutubeStorage } from "../youtube/storage/youtube-storage";
import type { RedditStorageInterface } from "../reddit/storage/reddit-storage";
import type { TiktokStorage } from "../tiktok/storage/tiktok-storage";
import type { EntitlementsStorage } from "../entitlements/storage/entitlements-storage";
import type { SocialStorageInterface } from "../social/types";
import type { ImagesStorageInterface } from "../images/storage/images-storage";
import type { AuthStorageInterface } from "../auth/storage/auth-storage";
import type { ContentEnrichmentStorageInterface } from "../content-enrichment/storage/content-enrichment-storage";
import type { UsersStorageInterface } from "../users/storage/types";
import type { TwitterStorageInterface } from "../twitter/storage/types";
import type { XDeveloperCredentialStorageInterface } from "../twitter/storage/x-developer-credential-storage";
import type { ContentProcessingStorageInterface } from "../content-processing/storage/content-processing-storage";
import type { McpActiveClientStorage } from "../mcp-server/types";
import type { McpServerStorageInterface } from "../mcp-server/storage/mcp-server-storage";
import type { NamedEntitiesStorageInterface } from "../named-entities/storage/named-entities-storage";
import type { NamedEntityIndexingStorageInterface } from "../named-entities/storage/named-entity-indexing-storage";
import type { QdrantNamedEntitiesStorageInterface } from "../named-entities/storage/qdrant-named-entities-storage";
import type { TwitterBotStorageInterface } from "../twitter-bot/storage/types";
import type { AutoTaggingStorage } from "../auto-tagging/storage/auto-tagging-storage";
import type { EntitlementsAiBillingStorage } from "../entitlements/types";
import type { AiBillingStorageInterface } from "../ai-billing/storage/types";
import type { TagPickerStorage } from "@app/common/features/tag-picker/storage";
import type { ContentBodyStorage } from "../content-bodies/storage/content-body-storage";
import type { ContentFetchStorage } from "../content-api/storage/content-fetch-storage";
import type { SettingsStorage } from "../settings/storage/settings-storage";
import type { MemexServicesStorage } from "../memex-services/storage/memex-services-storage";

export interface CoreServices {
  logger: LoggerServiceInterface;
}

export interface BackendServicesModules extends CoreServices {
  runtimeConfig: RuntimeConfig;
  edgeRuntime: EdgeRuntimeServiceInterface;
  contentEmbeddingConcurrency: ContentEmbeddingConcurrency;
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
  providerRuntime?: ProviderRuntimeServiceInterface;
}

export interface BackendStorageModules {
  annotations: AnnotationsStorageInterface;
  queryTracking: QueryTrackingStorage;
  user: UsersStorage;
  faviconFetcher: FaviconFetcherStorage;
  blog: BlogStorage;
  mediaTranscriptions: MediaTranscriptionStorage;
  pageInteractions: PageInteractionsStorage;
  pageInteractionObjects: PageInteractionsObjectStorage;
  contentBodies: ContentBodyStorage;
  contentFetches: ContentFetchStorage;
  sharing: SharingStorage;
  views?: ViewsStorage;
  books: BookStorage;
  facebook: FacebookStorage;
  instagram: InstagramStorage;
  linkedIn: LinkedInStorage;
  youtube: YoutubeStorage;
  reddit: RedditStorageInterface;
  tiktok: TiktokStorage;
  entitlements: EntitlementsStorage;
  elevenLabsCredentials: ElevenLabsCredentialStorage;
  social: SocialStorageInterface;
  images: ImagesStorageInterface;
  auth: AuthStorageInterface;
  contentEnrichment: ContentEnrichmentStorageInterface;
  users: UsersStorageInterface;
  twitter: TwitterStorageInterface;
  twitterCredentials: XDeveloperCredentialStorageInterface;
  contentProcessing: ContentProcessingStorageInterface;
  mcpServer: McpServerStorageInterface & McpActiveClientStorage;
  memexServices: MemexServicesStorage;
  settings: SettingsStorage;
  namedEntities: NamedEntitiesStorageInterface;
  namedEntitiesIndexing: NamedEntityIndexingStorageInterface;
  namedEntitiesQdrant?: QdrantNamedEntitiesStorageInterface;
  twitterBot: TwitterBotStorageInterface;
  autoTagging: AutoTaggingStorage;
  aiBilling: AiBillingStorageInterface & EntitlementsAiBillingStorage;
  aiModelCatalog: AIModelCatalogStorage;
  openRouterCredentials: OpenRouterCredentialStore;
  xSync: XSyncStorage;
  search: SearchStorage;
  chatThreadIndexing: ChatThreadIndexingStorage;
  searchViewKeywords: SearchViewKeywordsStorage;
  searchQdrant?: QdrantSearchStorage;
  searchQdrantSync?: QdrantSearchSyncStorage;
  tagPicker: TagPickerStorage;
}
