import type { XSyncStorage } from '../features/x-sync/storage'
import type { BackendDatabaseClient } from '../types/database'
import type { UsersStorage } from '@app/common/features/users/storage'
import type { FaviconStorage as FaviconFetcherStorage } from '@app/common/features/favicons/storage'
import type { BlogStorage } from '@app/common/features/blog/storage'
import type { MediaTranscriptionStorage } from '@app/common/features/media-transcription/storage'
import type { PageInteractionsStorage } from '../features/page-interactions/storage'
import type { PageInteractionsObjectStorage } from '../features/page-interactions/storage/objects'
import type { SharingStorage } from '../features/sharing/storage/sharing-storage'
import type { ElevenLabsCredentialStorage } from '../features/transcription/storage/eleven-labs-credential-storage'
import type { ViewsStorage } from '../features/views/storage/views-storage'
import type { BookStorage } from '../features/books/storage'
import type { ChatThreadIndexingStorage } from '../features/search/storage/chat-thread-indexing-storage'
import type { SearchStorage } from '../features/search/storage/search-storage'
import type { QdrantSearchStorage } from '../features/search/storage/qdrant-search-storage'
import type { SearchViewKeywordsStorage } from '../features/search/storage/search-view-keywords-storage'
import type { QdrantSearchSyncStorage } from '../features/search/storage/qdrant-search-sync-storage'
import type { QueryTrackingStorage } from '../features/query-tracking/storage'
import type { AIModelCatalogStorage } from '../features/ai-model-catalog/storage/ai-model-catalog-storage'
import type { OpenRouterCredentialStore } from '@app/common/features/entitlements/open-router-credentials'
import type { AnnotationsStorageInterface } from '../features/annotations/types'
import type { FacebookStorage } from '../features/facebook/storage'
import type { InstagramStorage } from '../features/instagram/storage'
import type { LinkedInStorage } from '../features/linkedIn/storage'
import type { YoutubeStorage } from '../features/youtube/storage'
import type { RedditStorageInterface } from '../features/reddit/storage'
import type { TiktokStorage } from '../features/tiktok/storage/tiktok-storage'
import type { EntitlementsStorage } from '../features/entitlements/storage'
import type { SocialStorageInterface } from '../features/social/types'
import type { ImagesStorageInterface } from '../features/images/storage'
import type { AuthStorageInterface } from '../features/auth/storage'
import type { ContentEnrichmentStorageInterface } from '../features/content-enrichment/storage/content-enrichment-storage'
import type { UsersStorageInterface } from '../features/users/storage'
import type { TwitterStorageInterface } from '../features/twitter/storage/types'
import type { XDeveloperCredentialStorageInterface } from '../features/twitter/storage/x-developer-credentials'
import type { ContentProcessingStorageInterface } from '../features/content-processing/storage'
import type { McpActiveClientStorage } from '../features/mcp-server/types'
import type { McpServerStorageInterface } from '../features/mcp-server/storage'
import type { NamedEntitiesStorageInterface } from '../features/named-entities/storage/named-entities-storage'
import type { NamedEntityIndexingStorageInterface } from '../features/named-entities/storage/named-entity-indexing-storage'
import type { QdrantNamedEntitiesStorageInterface } from '../features/named-entities/storage/qdrant-named-entities-storage'
import type { TwitterBotStorageInterface } from '../features/twitter-bot/storage/types'
import type { AutoTaggingStorage } from '../features/auto-tagging/storage'
import type { EntitlementsAiBillingStorage } from '../features/entitlements/types'
import type { AiBillingStorageInterface } from '../features/ai-billing/storage'
import type { TagPickerStorage } from '@app/common/features/tag-picker/storage'
import type { ContentBodyStorage } from '../features/content-bodies/storage'
import type { ContentFetchStorage } from '../features/content-api/storage/content-fetch-storage'
import type { SettingsStorage } from '../features/settings/storage/settings-storage'
import type { MemexServicesStorage } from '../features/memex-services/storage/memex-services-storage'

export interface BackendStorageModuleDeps {
    db: BackendDatabaseClient
    getServerTimestamp: () => number
}

export interface BackendStorageModules {
    annotations: AnnotationsStorageInterface
    queryTracking: QueryTrackingStorage
    user: UsersStorage
    faviconFetcher: FaviconFetcherStorage
    blog: BlogStorage
    mediaTranscriptions: MediaTranscriptionStorage
    pageInteractions: PageInteractionsStorage
    pageInteractionObjects: PageInteractionsObjectStorage
    contentBodies: ContentBodyStorage
    contentFetches: ContentFetchStorage
    sharing: SharingStorage
    views?: ViewsStorage
    books: BookStorage
    facebook: FacebookStorage
    instagram: InstagramStorage
    linkedIn: LinkedInStorage
    youtube: YoutubeStorage
    reddit: RedditStorageInterface
    tiktok: TiktokStorage
    entitlements: EntitlementsStorage
    elevenLabsCredentials: ElevenLabsCredentialStorage
    social: SocialStorageInterface
    images: ImagesStorageInterface
    auth: AuthStorageInterface
    contentEnrichment: ContentEnrichmentStorageInterface
    users: UsersStorageInterface
    twitter: TwitterStorageInterface
    twitterCredentials: XDeveloperCredentialStorageInterface
    contentProcessing: ContentProcessingStorageInterface
    mcpServer: McpServerStorageInterface & McpActiveClientStorage
    memexServices: MemexServicesStorage
    settings: SettingsStorage
    namedEntities: NamedEntitiesStorageInterface
    namedEntitiesIndexing: NamedEntityIndexingStorageInterface
    namedEntitiesQdrant?: QdrantNamedEntitiesStorageInterface
    twitterBot: TwitterBotStorageInterface
    autoTagging: AutoTaggingStorage
    aiBilling: AiBillingStorageInterface & EntitlementsAiBillingStorage
    aiModelCatalog: AIModelCatalogStorage
    openRouterCredentials: OpenRouterCredentialStore
    xSync: XSyncStorage
    search: SearchStorage
    chatThreadIndexing: ChatThreadIndexingStorage
    searchViewKeywords: SearchViewKeywordsStorage
    searchQdrant?: QdrantSearchStorage
    searchQdrantSync?: QdrantSearchSyncStorage
    tagPicker: TagPickerStorage
}
