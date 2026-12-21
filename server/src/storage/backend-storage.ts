import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { getEnv } from '../utils/env'
import { OpenRouterCredentialStore } from '@app/common/features/entitlements/open-router-credentials'
import { EncryptedProviderCredentialStore } from '@app/common/features/provider-credentials/encrypted-provider-credential-store'
import { maskElevenLabsApiKey } from '@app/common/features/transcription/elevenlabs-credentials'
import { ElevenLabsCredentialStorage } from '../features/transcription/storage/eleven-labs-credential-storage'
import { AIModelCatalogStorage } from '../features/ai-model-catalog/storage/ai-model-catalog-storage'
import type { BackendDatabaseClient } from '../types/database'
import type { BackendStorageModules } from './types'
import { UsersStorage } from '@app/common/features/users/storage'
import { FaviconStorage as FaviconFetcherStorage } from '@app/common/features/favicons/storage'
import { BlogStorage } from '@app/common/features/blog/storage'
import { MediaTranscriptionStorage } from '@app/common/features/media-transcription/storage'
import { PageInteractionsStorage } from '../features/page-interactions/storage'
import { PageInteractionsObjectStorage } from '../features/page-interactions/storage/objects'
import { composePageInteractionsStorage } from '@app/common/features/page-interactions/logic'
import { CommonStorageModuleDeps } from '@app/common/storage/types'
import { SharingStorage } from '../features/sharing/storage/sharing-storage'
import { ViewsStorage } from '../features/views/storage/views-storage'
import { BookStorage } from '../features/books/storage'
import { ChatThreadIndexingStorage } from '../features/search/storage/chat-thread-indexing-storage'
import { SearchStorage } from '../features/search/storage/search-storage'
import { SearchViewKeywordsStorage } from '../features/search/storage/search-view-keywords-storage'
import { createDirectSearchQueries } from '../features/search/storage/pg-direct'
import { BackendSentryService } from '../features/error-handling/services/sentry'
import { isTestMode } from '../utils/env'
import { QueryTrackingStorage } from '../features/query-tracking/storage'
import { AnnotationsStorage } from '../features/annotations/storage/annotations-storage'
import { FacebookStorage } from '../features/facebook/storage'
import { InstagramStorage } from '../features/instagram/storage'
import { LinkedInStorage } from '../features/linkedIn/storage'
import { YoutubeStorage } from '../features/youtube/storage'
import { RedditStorage } from '../features/reddit/storage'
import { TiktokStorage } from '../features/tiktok/storage/tiktok-storage'
import { EntitlementsStorage } from '../features/entitlements/storage'
import { SocialStorage } from '../features/social/storage/social-storage'
import { SettingsStorage } from '../features/settings/storage/settings-storage'
import { ImagesStorage } from '../features/images/storage'
import { AuthStorage } from '../features/auth/storage'
import { ContentEnrichmentStorage } from '../features/content-enrichment/storage/content-enrichment-storage'
import { UsersStorage as FeatureUsersStorage } from '../features/users/storage'
import { TwitterStorage } from '../features/twitter/storage/twitter-storage'
import { XDeveloperCredentialStorage } from '../features/twitter/storage/x-developer-credentials'
import { ContentProcessingStorage } from '../features/content-processing/storage'
import { McpServerStorage } from '../features/mcp-server/storage'
import { MemexServicesStorage } from '../features/memex-services/storage/memex-services-storage'
import { NamedEntitiesStorage } from '../features/named-entities/storage/named-entities-storage'
import { NamedEntityIndexingStorage } from '../features/named-entities/storage/named-entity-indexing-storage'
import {
    DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION,
    QdrantNamedEntitiesStorage,
    type QdrantNamedEntitiesConfig,
} from '../features/named-entities/storage/qdrant-named-entities-storage'
import { TwitterBotStorage } from '../features/twitter-bot/storage/twitter-bot-storage'
import { AutoTaggingStorage } from '../features/auto-tagging/storage'
import { TagPickerStorage } from '@app/common/features/tag-picker/storage'
import type { ObjectStorageServiceInterface } from '../services/object-storage'
import { ContentBodyStorage } from '../features/content-bodies/storage'
import { ContentFetchStorage } from '../features/content-api/storage/content-fetch-storage'

const directSearchSentry = new BackendSentryService({
    dsn: getEnv('SENTRY_DSN'),
    isEnabled: () =>
        Boolean(getEnv('SENTRY_DSN')) &&
        !isTestMode() &&
        process.env.NODE_ENV !== 'test',
    getEnvironment: () => process.env.NODE_ENV || 'production',
})
export const directSearchQueries = createDirectSearchQueries((error, context) =>
    directSearchSentry.captureException(error, { context }),
)

interface BackendStorageDeps {
    initDb: () => unknown // For backward compatibility during migration
    db: BackendDatabaseClient
    objectStorage: ObjectStorageServiceInterface
    getServerTimestamp: () => number
}

export function createBackendStorage(
    deps: BackendStorageDeps &
        Pick<BackendStorageModules, 'searchQdrant' | 'xSync'>,
): BackendStorageModules {
    const logger = new ConsoleLoggerService({ minLevel: 'info' })
    const openRouterKeyEncryptionKey = getEnv('OPENROUTER_KEY_ENCRYPTION_KEY')
    const commonDeps = {
        storage: deps.db,
        getServerTimestamp: deps.getServerTimestamp,
    } satisfies CommonStorageModuleDeps
    const qdrantNamedEntities = createDefaultQdrantNamedEntitiesStorage()
    const contentBodies = new ContentBodyStorage(deps.objectStorage)

    const entitlements = new EntitlementsStorage({ db: deps.db, logger })
    return {
        xSync: deps.xSync,
        annotations: new AnnotationsStorage(deps.db),
        queryTracking: new QueryTrackingStorage(deps.db),
        user: new UsersStorage(commonDeps),
        faviconFetcher: new FaviconFetcherStorage({
            uploadObject: (params) => deps.objectStorage.upload(params),
        }),
        blog: new BlogStorage(commonDeps),
        mediaTranscriptions: new MediaTranscriptionStorage(commonDeps),
        pageInteractions: composePageInteractionsStorage(
            new PageInteractionsStorage(
                deps.db,
                deps.getServerTimestamp,
                contentBodies,
            ),
        ),
        pageInteractionObjects: new PageInteractionsObjectStorage(
            deps.objectStorage,
        ),
        contentBodies,
        contentFetches: new ContentFetchStorage({
            uploadObject: (params) => deps.objectStorage.upload(params),
        }),
        sharing: new SharingStorage(deps.db),
        views: new ViewsStorage(deps.db),
        books: new BookStorage(deps.db, deps.objectStorage),
        facebook: new FacebookStorage(deps.db, deps.objectStorage),
        instagram: new InstagramStorage(deps.db, deps.objectStorage),
        linkedIn: new LinkedInStorage(deps.db),
        youtube: new YoutubeStorage(deps.db, deps.objectStorage, contentBodies),
        reddit: new RedditStorage(deps.db, deps.objectStorage),
        tiktok: new TiktokStorage(deps.db, deps.objectStorage),
        entitlements,
        elevenLabsCredentials: new ElevenLabsCredentialStorage(
            new EncryptedProviderCredentialStore({
                db: deps.db,
                encryptionKey: openRouterKeyEncryptionKey,
                encryptionKeyName: 'OPENROUTER_KEY_ENCRYPTION_KEY',
                provider: 'elevenlabs',
                createKeyHint: maskElevenLabsApiKey,
            }),
        ),
        social: new SocialStorage(deps.objectStorage),
        images: new ImagesStorage(deps.db, deps.objectStorage),
        auth: new AuthStorage(deps.db, deps.objectStorage),
        contentEnrichment: new ContentEnrichmentStorage(
            deps.db,
            deps.objectStorage,
        ),
        users: new FeatureUsersStorage(deps.objectStorage),
        twitter: new TwitterStorage(deps.db, deps.objectStorage),
        twitterCredentials: new XDeveloperCredentialStorage(
            deps.db,
            openRouterKeyEncryptionKey,
        ),
        contentProcessing: new ContentProcessingStorage(deps.db),
        mcpServer: new McpServerStorage(deps.db),
        memexServices: new MemexServicesStorage(deps.db),
        settings: new SettingsStorage(deps.db),
        namedEntities: new NamedEntitiesStorage(deps.db),
        namedEntitiesIndexing: new NamedEntityIndexingStorage(deps.db),
        namedEntitiesQdrant: qdrantNamedEntities,
        twitterBot: new TwitterBotStorage(deps.db),
        autoTagging: new AutoTaggingStorage(deps.db),
        aiBilling: entitlements,
        aiModelCatalog: new AIModelCatalogStorage(deps.db),
        openRouterCredentials: new OpenRouterCredentialStore({
            db: deps.db,
            encryptionKey: openRouterKeyEncryptionKey,
        }),
        search: new SearchStorage(deps.db, directSearchQueries),
        searchViewKeywords: new SearchViewKeywordsStorage(deps.db),
        chatThreadIndexing: new ChatThreadIndexingStorage(deps.db),
        searchQdrant: deps.searchQdrant,
        tagPicker: new TagPickerStorage(commonDeps),
    }
}

export function createQdrantNamedEntitiesStorage(
    config: Omit<QdrantNamedEntitiesConfig, 'memoryMode'>,
): QdrantNamedEntitiesStorage {
    return new QdrantNamedEntitiesStorage({
        ...config,
        memoryMode: getEnv('MEMEX_PERF_QDRANT_MEMORY_MODE'),
    })
}

function createDefaultQdrantNamedEntitiesStorage():
    | QdrantNamedEntitiesStorage
    | undefined {
    const endpoint = getEnv('QDRANT_URL').trim()
    if (!endpoint) return undefined
    const writeApiKey = getEnv('QDRANT_API_KEY').trim()
    return createQdrantNamedEntitiesStorage({
        endpoint,
        apiKey: writeApiKey || getEnv('QDRANT_READ_API_KEY'),
        collection:
            getEnv('QDRANT_NAMED_ENTITIES_COLLECTION') ||
            DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION,
        timeoutMs: 30_000,
    })
}
