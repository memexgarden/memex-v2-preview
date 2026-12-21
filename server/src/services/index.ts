import { getMemexWebAppOrigin } from '../utils/web-app-origin'
import { EdgeRuntimeService } from '../features/core/services/edge-runtime-service'
import { XCredentialSetupService } from '../features/twitter/services/x-credential-setup-service'
import { resolveFunctionsEndpoint } from '@app/common/features/cloud-functions/services/function-endpoint'
import {
    createLazyOpenRouter,
    createLazyOpenRouterChat,
    createLazyOpenRouterEmbeddings,
    createOpenRouter,
    createOpenRouterChatService,
    createOpenRouterEmbeddingService,
} from './create-open-router'
import { TypeSafeService } from '../features/typesafe/services/type-safe-service'
import { createAdminDatabaseClient } from '../setup/database-client'
import { AssemblyAIService } from '../features/assembly-ai/services/assembly-ai-service'
import { XTwitterBotService } from '../features/twitter-bot/services/x-twitter-bot-service'
import { InstanceAuthSharingInviteService } from '../features/sharing/services/instance-auth-sharing-invite-service'
import type { AirtableServiceInterface } from '../features/airtable/types'
import type { FeaturebaseServiceInterface } from '../features/featurebase/services/index'
import type { MediaTranscriptionServiceInterface } from '../features/media-transcription/services/index'
import type { XaiSpeechToTextServiceInterface } from '../features/xai/services/index'
import { createLazyStripeService } from './stripe-lazy-proxy'
import type { RevenueCatServiceInterface } from '../features/entitlements/services/revenuecat'
import type { RedditServiceInterface } from '../features/reddit/services/index'
import type { ScraperServiceInterface } from '../features/scrapers/types'
import { XOwnKeysService } from '../features/twitter/services/x-own-keys-service'
import type { TiktokServiceInterface } from '../features/tiktok/types'
import type { RumbleServiceInterface } from '../features/rumble/services'
import type { FacebookServiceInterface } from '../features/facebook/services/index'
import type { InstagramServiceInterface } from '../features/instagram/services/index'
import type { TwitterServiceInterface } from '../features/twitter/services/types'
import type {
    YoutubeChannelServiceInterface,
    YoutubeTranscriptServiceInterface,
} from '../features/youtube/services/index'
import { YoutubeService } from '../features/youtube/services/index'
import type { SharingInviteServiceInterface } from '../features/sharing/services/index'
import type { BooksServiceInterface } from '../features/books/services/index'
import { PdfIngestionRunnerService } from '../features/pdf-ingestion/services'
import { AutoTaggingBackfillRunnerService } from '../features/auto-tagging/services'
import {
    HttpMediaTranscriptionRunnerService,
    HttpSaveContentBulkImportRunnerService,
} from '../features/page-interactions/services'
import { createProviderRuntimeService } from '../features/ai-runtime/services'
import { EmojiDataService } from '../features/emoji-data/services'
import { BlogService } from '../features/blog/services/blog-service'
import { KindleClippingsService } from '../features/kindle-clippings/services'
import { CloudFunctionService } from './cloud-function-service'
import { LinkedInService } from '../features/linkedIn/services'
import { SafeOutboundRequestService } from './safe-outbound-request-service'
import { setFaviconFetch } from '@app/common/features/favicons/utils'
import {
    fetchRemoteRasterImage,
    RemoteImageService,
} from './remote-image-service'
import { backendLogger } from '../runtime/core/backend-logger'
import { SocialService } from '../features/social/services/social-service'
import { ImagesService } from '../features/images/services'
import { parseContentEmbeddingConcurrency } from '../features/search/logic/content-embedding-concurrency'
import { PostgrestSearchService } from '../features/search/services/postgrest-search-service'
import { AuthService, AuthAdminService } from '../features/auth/services'
import { createInstanceAuthRequest } from '../features/auth/services/instance-auth'
import { resolveApiRouting } from '../features/self-hosting/api-routing'
import { ContentEnrichmentService } from '../features/content-enrichment/services/content-enrichment-service'
import { UsersService } from '../features/users/services'
import { FetchPageInteractionsService } from '../features/page-interactions/services'
import {
    createFirebaseIdToken,
    createServiceAccountAccessToken,
    MemexV1FirestoreSource,
    parseMemexV1ServiceAccount,
} from '../features/memex-v1-migration/source'
import { MEMEX_V1_FIREBASE_PROJECT_ID } from '../features/memex-v1-migration/contracts'
import {
    resolveSocialContentProviderConfig,
    SocialContentProviderService,
    wrapFacebookService,
    wrapInstagramService,
    wrapLinkedInService,
    wrapRedditService,
    wrapTiktokService,
    wrapTwitterService,
} from '../features/social-content/services'
import { getEnv, isEmulator, isTestMode, requireEnv } from '../utils/env'
import { memoizeAsyncFactory, memoizeSyncFactory } from './lazy'
import type {
    AssemblyAIServiceInterface,
    BackendServicesModules,
} from './types'
import type { BackendDatabaseClient } from '../types/database'
import { CryptoService } from '@app/common/services/crypto'
import { BackendSentryService } from '../features/error-handling/services/sentry'
import { createRuntimeConfig } from '@app/common/services/runtime-config'
import {
    HOSTED_MEMEX_PUBLIC_ORIGIN,
    resolveMemexApiUrl,
} from '@app/common/features/self-hosting/endpoints'

const DEFAULT_LOCAL_MEDIA_TRANSCRIPTION_SERVICE_URL =
    'http://127.0.0.1:8082/transcribe'
const DEFAULT_LOCAL_BACKGROUND_WORKERS_URL = 'http://127.0.0.1:8082'
const getDefaultProdMediaTranscriptionServiceUrl = (): string =>
    `${resolveMemexApiUrl(
        getEnv('MEMEX_PUBLIC_ORIGIN') || HOSTED_MEMEX_PUBLIC_ORIGIN,
        'transcription/transcribe',
    )}?source=backend`

function getPositiveIntegerEnvValue(
    envKey: string,
    fallbackValue?: number,
): number | undefined {
    const rawValue = getEnv(envKey)?.trim()
    if (!rawValue?.length) {
        return fallbackValue
    }

    const parsedValue = Number(rawValue)
    if (!Number.isFinite(parsedValue) || parsedValue <= 0) {
        return fallbackValue
    }

    return Math.trunc(parsedValue)
}

function resolveMediaTranscriptionServiceUrl(): string {
    const defaultProductionUrl = getDefaultProdMediaTranscriptionServiceUrl()
    const configuredUrl = getEnv('MEDIA_TRANSCRIPTION_SERVICE_URL')

    if (
        isEmulator() &&
        (!configuredUrl || configuredUrl === defaultProductionUrl)
    ) {
        return DEFAULT_LOCAL_MEDIA_TRANSCRIPTION_SERVICE_URL
    }

    return configuredUrl || defaultProductionUrl
}

function getFirstConfiguredEnvValue(envKeys: string[]): string | undefined {
    for (const envKey of envKeys) {
        const value = getEnv(envKey).trim()
        if (value.length > 0) {
            return value
        }
    }

    return undefined
}

export function resolveStripeConfig(): {
    secretKey: string
} {
    return {
        secretKey: getFirstConfiguredEnvValue(['STRIPE_SECRET_KEY']) ?? '',
    }
}

export async function createStripeService(config?: {
    secretKey: string
    logger: BackendServicesModules['logger']
}) {
    const { StripeService } =
        await import('../features/entitlements/services/stripe-service.js')
    const { secretKey } = config ?? resolveStripeConfig()
    return new StripeService({
        secretKey,
        webAppOrigin: getMemexWebAppOrigin(),
        logger: config?.logger ?? backendLogger,
    })
}

export function resolveXApiConfig(): {
    bearerToken: string
} {
    return {
        bearerToken:
            getFirstConfiguredEnvValue([
                'X_API_BEARER_TOKEN',
                'TWITTER_BOT_BEARER_TOKEN',
                'X_BEARER_TOKEN',
                'TWITTER_BEARER_TOKEN',
            ]) ?? '',
    }
}

function resolveLocalBackgroundWorkersUrl(): string {
    const deno = (
        globalThis as {
            Deno?: { env?: { get(name: string): string | undefined } }
        }
    ).Deno
    if (!deno?.env) return ''

    const localUrl =
        deno.env.get('MEMEX_API_URL') ||
        deno.env.get('LOCAL_MEMEX_URL') ||
        deno.env.get('API_URL') ||
        ''
    const isLocal =
        localUrl.includes('127.0.0.1') ||
        localUrl.includes('localhost') ||
        localUrl.includes('10.0.2.2') ||
        localUrl.includes('0.0.0.0')

    return isLocal ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : ''
}

const FAVICON_MAX_RESPONSE_BYTES = 5 * 1024 * 1024

function resolveLocalPdfIngestionWorkerUrl(): string {
    const deno = (
        globalThis as {
            Deno?: { env?: { get(name: string): string | undefined } }
        }
    ).Deno
    if (!deno?.env) return ''

    const localUrl =
        deno.env.get('MEMEX_API_URL') ||
        deno.env.get('LOCAL_MEMEX_URL') ||
        deno.env.get('API_URL') ||
        ''
    const isLocal =
        localUrl.includes('127.0.0.1') ||
        localUrl.includes('localhost') ||
        localUrl.includes('10.0.2.2') ||
        localUrl.includes('0.0.0.0')

    return isLocal ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : ''
}

function readFirecrawlConfig() {
    const maxConcurrency = Number.parseInt(
        getEnv('FIRECRAWL_SCRAPE_CONCURRENCY').trim(),
        10,
    )
    return {
        apiKey: getEnv('FIRECRAWL_API_KEY').trim(),
        baseUrl:
            getEnv('FIRECRAWL_API_BASE_URL').trim() ||
            'https://api.firecrawl.dev',
        maxConcurrency:
            Number.isFinite(maxConcurrency) && maxConcurrency > 0
                ? maxConcurrency
                : 2,
    }
}

export function createBackendServices(options?: {
    db?: BackendDatabaseClient
    authFetch?: typeof globalThis.fetch
    contentEnrichmentFetch?: typeof globalThis.fetch
    memexV1Source?: BackendServicesModules['memexV1Source']
}): BackendServicesModules {
    const db = options?.db ?? createAdminDatabaseClient()
    const logger = backendLogger
    const safeOutboundRequests = new SafeOutboundRequestService(
        globalThis.fetch.bind(globalThis),
    )
    setFaviconFetch((url, init) =>
        safeOutboundRequests.fetchResponse(url, {
            allowedProtocols: ['https:'],
            method: init.method === 'HEAD' ? 'HEAD' : 'GET',
            headers: init.headers,
            signal: init.signal ?? undefined,
            maxResponseBytes: FAVICON_MAX_RESPONSE_BYTES,
        }),
    )
    const pageInteractions = new FetchPageInteractionsService({
        fetch: globalThis.fetch.bind(globalThis),
        logger,
        firecrawl: readFirecrawlConfig(),
        fetchOutboundResponse: (url, options) =>
            safeOutboundRequests.fetchResponse(url, options),
    })
    const firebaseServiceAccountJson = getEnv(
        'V1_FIREBASE_SERVICE_ACCOUNT_JSON',
    )
    const firebaseApiKey = getEnv('V1_FIREBASE_API_KEY')
    const getMemexV1Source = memoizeSyncFactory(
        () =>
            new MemexV1FirestoreSource({
                projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
                getAccessToken: () =>
                    createServiceAccountAccessToken(
                        parseMemexV1ServiceAccount(firebaseServiceAccountJson),
                    ),
                getFirebaseIdToken: (legacyFirebaseUid) =>
                    createFirebaseIdToken({
                        serviceAccount: parseMemexV1ServiceAccount(
                            firebaseServiceAccountJson,
                        ),
                        apiKey: firebaseApiKey,
                        legacyFirebaseUid,
                    }),
            }),
    )
    const nodeEnv = getEnv('NODE_ENV')
    const sentryEnabled =
        !isTestMode() && Boolean(getEnv('SENTRY_DSN')) && nodeEnv !== 'test'
    const backendSentry = new BackendSentryService({
        dsn: getEnv('SENTRY_DSN'),
        isEnabled: () => sentryEnabled,
        getEnvironment: () => nodeEnv || 'production',
    })
    const socialContentProviderConfig = resolveSocialContentProviderConfig(
        (key) => getEnv(key),
    )
    const socialContentProvider = new SocialContentProviderService(
        socialContentProviderConfig,
    )
    const acquireSocialContent = socialContentProvider.acquire.bind(
        socialContentProvider,
    )
    const twitterRequestTimeoutMs = getPositiveIntegerEnvValue(
        'TWITTER_REQUEST_TIMEOUT_MS',
    )
    const twitterBotRequestTimeoutMs = getPositiveIntegerEnvValue(
        'TWITTER_BOT_REQUEST_TIMEOUT_MS',
    )
    const mediaTranscriptionRequestTimeoutMs = getPositiveIntegerEnvValue(
        'MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS',
    )
    const mediaTranscriptionMaxAttempts = getPositiveIntegerEnvValue(
        'MEDIA_TRANSCRIPTION_REQUEST_MAX_ATTEMPTS',
    )
    const xaiSpeechToTextRequestTimeoutMs = getPositiveIntegerEnvValue(
        'XAI_SPEECH_TO_TEXT_REQUEST_TIMEOUT_MS',
    )

    const openRouterRequestTimeoutMs = getPositiveIntegerEnvValue(
        'OPEN_ROUTER_REQUEST_TIMEOUT_MS',
    )
    const getOpenRouterChat = memoizeSyncFactory(() =>
        createOpenRouterChatService({
            requestTimeoutMs: openRouterRequestTimeoutMs,
        }),
    )
    const getOpenRouterEmbeddings = memoizeSyncFactory(() =>
        createOpenRouterEmbeddingService({
            requestTimeoutMs: openRouterRequestTimeoutMs,
        }),
    )
    const getOpenRouter = memoizeSyncFactory(() =>
        createOpenRouter({
            db,
            openRouterChat: getOpenRouterChat(),
            openRouterEmbeddings: getOpenRouterEmbeddings(),
        }),
    )
    const getTwitterBot = memoizeSyncFactory(
        () =>
            new XTwitterBotService({
                logger: backendLogger,
                webhookSecret: getEnv('TWITTER_BOT_WEBHOOK_SECRET'),
                apiKey: getEnv('TWITTER_BOT_API_KEY'),
                apiKeySecret: getEnv('TWITTER_BOT_API_KEY_SECRET'),
                accessToken: getEnv('TWITTER_BOT_ACCESS_TOKEN'),
                accessTokenSecret: getEnv('TWITTER_BOT_ACCESS_TOKEN_SECRET'),
                apiBaseUrl: getEnv('TWITTER_BOT_API_BASE_URL'),
                dryRun: getEnv('TWITTER_BOT_DRY_RUN') === 'true',
                requestTimeoutMs: twitterBotRequestTimeoutMs,
            }),
    )
    const getYoutubeTranscripts =
        memoizeAsyncFactory<YoutubeTranscriptServiceInterface>(
            async () => socialContentProvider,
        )
    const getYoutubeChannels = memoizeAsyncFactory(
        async () => socialContentProvider,
    )
    const getTwitter = memoizeAsyncFactory(async () => {
        const { TwitterService } =
            await import('../features/twitter/services/twitter-service.js')
        return wrapTwitterService({
            provider: socialContentProvider,
            legacy: new TwitterService({
                rapidApiKey: getEnv('RAPIDAPI_KEY'),
                requestTimeoutMs: twitterRequestTimeoutMs,
            }),
            xApiBearerToken: resolveXApiConfig().bearerToken,
        })
    })
    const getFacebook = memoizeAsyncFactory(async () => {
        const { FacebookService } =
            await import('../features/facebook/services/index.js')
        return wrapFacebookService({
            acquire: acquireSocialContent,
            legacy: new FacebookService(),
        })
    })
    const getInstagram = memoizeAsyncFactory(async () => {
        const { InstagramService } =
            await import('../features/instagram/services/index.js')
        return wrapInstagramService({
            acquire: acquireSocialContent,
            legacy: new InstagramService(),
        })
    })
    const getTiktok = memoizeAsyncFactory(async () => {
        const { TiktokService } =
            await import('../features/tiktok/services/tiktok-service.js')
        return wrapTiktokService({
            acquire: acquireSocialContent,
            legacy: new TiktokService(
                new SafeOutboundRequestService((input, init) =>
                    fetch(input, init),
                ),
            ),
        })
    })
    const getReddit = memoizeAsyncFactory(async () => {
        const {
            RedditService,
            mapReddit3PostToEntity,
            mapSubredditAboutToEntity,
        } = await import('../features/reddit/services/index.js')
        return wrapRedditService({
            acquire: acquireSocialContent,
            config: socialContentProviderConfig,
            legacy: new RedditService(),
            mapReddit3PostToEntity,
            mapSubredditAboutToEntity,
        })
    })
    const stripeConfig = resolveStripeConfig()
    const getStripe = memoizeAsyncFactory(() =>
        createStripeService({ ...stripeConfig, logger: backendLogger }),
    )
    const getRevenueCat = memoizeAsyncFactory(async () => {
        const { RevenueCatService } =
            await import('../features/entitlements/services/revenue-cat-service.js')
        return new RevenueCatService({
            apiKey: getEnv('REVENUECAT_SECRET_API_KEY'),
        })
    })
    const airtableIsEmulator = isEmulator()
    const getAirtable = memoizeAsyncFactory(async () => {
        const { AirtableService } =
            await import('../features/airtable/services/airtable-service.js')
        return new AirtableService({
            apiKey: getEnv('AIRTABLE_API_KEY'),
            baseId: getEnv('AIRTABLE_BASE_ID'),
            tableId: getEnv('AIRTABLE_TABLE_ID'),
            isEmulator: airtableIsEmulator,
        })
    })
    const getFeaturebase = memoizeAsyncFactory(async () => {
        const { FeaturebaseService } =
            await import('../features/featurebase/services/index.js')
        return new FeaturebaseService({
            apiKey: getEnv('FEATUREBASE_API_KEY'),
        })
    })
    const getAssemblyAI = memoizeSyncFactory(
        () =>
            new AssemblyAIService({
                apiKey: getEnv('ASSEMBLY_AI_API_KEY'),
            }),
    )
    const getMediaTranscription = memoizeAsyncFactory(async () => {
        const { MediaTranscriptionService } =
            await import('../features/media-transcription/services/index.js')
        return new MediaTranscriptionService({
            logger,
            serviceUrl: resolveMediaTranscriptionServiceUrl(),
            authToken: getEnv('MEDIA_TRANSCRIPTION_SERVICE_TOKEN'),
            requestTimeoutMs: mediaTranscriptionRequestTimeoutMs,
            maxAttempts: mediaTranscriptionMaxAttempts,
        })
    })
    const getXaiSpeechToText = memoizeAsyncFactory(async () => {
        const { XaiSpeechToTextService } =
            await import('../features/xai/services/index.js')
        return new XaiSpeechToTextService({
            apiKey: getEnv('XAI_API_KEY'),
            requestTimeoutMs: xaiSpeechToTextRequestTimeoutMs,
        })
    })
    const getSharingInvites = memoizeSyncFactory(
        () =>
            new InstanceAuthSharingInviteService(
                createInstanceAuthRequest({
                    origin: resolveApiRouting(getEnv).authUrl,
                    key: requireEnv('MEMEX_AUTH_KEY'),
                    fetch: options?.authFetch,
                }),
            ),
    )
    const getBooks = memoizeAsyncFactory(async () => {
        const { GoogleBooksService } =
            await import('../features/books/services/index.js')
        return new GoogleBooksService({
            apiKey: getEnv('GOOGLE_BOOKS_API_KEY'),
            fetch: globalThis.fetch.bind(globalThis),
        })
    })

    const youtubeChannels: YoutubeChannelServiceInterface = {
        searchChannels: async (query) =>
            (await getYoutubeChannels()).searchChannels(query),
        fetchChannelInfo: async (channelId) =>
            (await getYoutubeChannels()).fetchChannelInfo(channelId),
        fetchChannelVideoPage: async (channelId, options) =>
            (await getYoutubeChannels()).fetchChannelVideoPage!(
                channelId,
                options,
            ),
        fetchChannelVideos: async (channelId, options) =>
            (await getYoutubeChannels()).fetchChannelVideos(channelId, options),
    }

    const configuredPublicOrigin = getEnv('MEMEX_PUBLIC_ORIGIN')
    const publicOrigin = configuredPublicOrigin.trim().replace(/\/+$/, '')
    const contentEnrichmentFetch =
        options?.contentEnrichmentFetch ?? globalThis.fetch.bind(globalThis)
    const contentEnrichmentOutbound = new SafeOutboundRequestService(
        contentEnrichmentFetch,
    )
    const runtimeConfig = createRuntimeConfig({
        environment: {
            useEmulator: getEnv('VITE_USE_EMULATOR'),
            mode: getEnv('MODE'),
            publicOrigin:
                publicOrigin ||
                (isEmulator() ? undefined : HOSTED_MEMEX_PUBLIC_ORIGIN),
            isVitest: getEnv('VITEST'),
            vitestPoolId: getEnv('VITEST_POOL_ID'),
            vitestWorkerId: getEnv('VITEST_WORKER_ID'),
            nodeEnv,
        },
        localPublicImageFunctionBaseUrl: 'http://localhost:54321',
    })

    const functionsUrl = getEnv('MEMEX_FUNCTIONS_URL')
    return {
        logger,
        runtimeConfig,
        contentEmbeddingConcurrency: parseContentEmbeddingConcurrency(
            getEnv('CONTENT_EMBEDDING_CONCURRENCY'),
        ),
        crypto: new CryptoService(globalThis.crypto),
        backendSentry,
        xCredentialSetup: new XCredentialSetupService(
            getEnv('OPENROUTER_KEY_ENCRYPTION_KEY'),
        ),
        social: new SocialService(globalThis.fetch.bind(globalThis)),
        images: new ImagesService(globalThis.fetch.bind(globalThis)),
        search: new PostgrestSearchService(
            globalThis.fetch.bind(globalThis),
            functionsUrl,
        ),
        auth: new AuthService(globalThis.fetch.bind(globalThis), {
            clientId: getEnv('GOOGLE_CLIENT_ID'),
            clientSecret: getEnv('GOOGLE_CLIENT_SECRET'),
        }),
        authAdmin: new AuthAdminService(options?.authFetch),
        contentEnrichment: new ContentEnrichmentService({
            fetch: contentEnrichmentFetch,
            fetchRasterImage: (sourceUrl, options) =>
                fetchRemoteRasterImage(
                    contentEnrichmentOutbound,
                    sourceUrl,
                    options,
                ),
            imageOptimization: {
                publicOrigin:
                    configuredPublicOrigin || HOSTED_MEMEX_PUBLIC_ORIGIN,
                baseUrl:
                    getEnv('IMAGE_CONVERSION_SERVICE_URL') ||
                    getEnv('MEDIA_IMAGE_CONVERSION_SERVICE_URL') ||
                    getEnv('MEDIA_TRANSCRIPTION_SERVICE_URL'),
                useLocalService: isEmulator(),
                token: getEnv('MEDIA_TRANSCRIPTION_SERVICE_TOKEN'),
            },
        }),
        users: new UsersService(globalThis.fetch.bind(globalThis)),
        pageInteractions,
        edgeRuntime: new EdgeRuntimeService(),
        get memexV1Source() {
            return options?.memexV1Source ?? getMemexV1Source()
        },
        cloudFunctions: new CloudFunctionService({
            db,
            fetch: globalThis.fetch.bind(globalThis),
            baseUrl: resolveFunctionsEndpoint(
                getEnv('MEMEX_API_URL'),
                functionsUrl,
            ),
            serviceRoleKey: getEnv('MEMEX_SERVICE_ROLE_KEY'),
        }),
        linkedIn: wrapLinkedInService({
            acquire: acquireSocialContent,
            config: socialContentProviderConfig,
            legacy: new LinkedInService(globalThis.fetch.bind(globalThis)),
        }),
        safeOutboundRequests,
        remoteImages: new RemoteImageService({
            fetch: globalThis.fetch.bind(globalThis),
            logger: backendLogger,
        }),
        blog: new BlogService({
            fetch: globalThis.fetch.bind(globalThis),
            deploymentHookUrl: getEnv('CLOUDFLARE_DEPLOY_HOOK'),
        }),
        kindleClippings: new KindleClippingsService(
            globalThis.fetch.bind(globalThis),
        ),
        emojiData: new EmojiDataService(globalThis.fetch.bind(globalThis)),
        typeSafe: new TypeSafeService({
            apiKey: getEnv('TYPESAFE_API_KEY'),
            model: getEnv('TYPESAFE_MODEL').trim() || undefined,
            requestTimeoutMs: getPositiveIntegerEnvValue(
                'TYPESAFE_REQUEST_TIMEOUT_MS',
            ),
            onRetry: (error, attempt) =>
                backendSentry.captureException(error, {
                    context: 'typesafe-evaluation-retry',
                    extras: { status: error.status, attempt },
                }),
        }),
        openRouter: createLazyOpenRouter(getOpenRouter),
        openRouterChat: createLazyOpenRouterChat(getOpenRouterChat),
        openRouterEmbeddings: createLazyOpenRouterEmbeddings(
            getOpenRouterEmbeddings,
        ),
        youtubeTranscripts: {
            fetchVideoInfo: async (videoId) =>
                (await getYoutubeTranscripts()).fetchVideoInfo(videoId),
            fetchTranscript: async (videoId, language) =>
                (await getYoutubeTranscripts()).fetchTranscript(
                    videoId,
                    language,
                ),
            fetchAudio: async (videoId) => {
                const service = await getYoutubeTranscripts()
                if (!service.fetchAudio) {
                    throw new Error(
                        'The configured social provider cannot fetch YouTube audio',
                    )
                }
                return service.fetchAudio(videoId)
            },
        } satisfies YoutubeTranscriptServiceInterface,
        youtubeChannels,
        youtube: new YoutubeService(globalThis.fetch.bind(globalThis)),
        xOwnKeys: new XOwnKeysService(),
        twitter: {
            fetchBroadcast: async (broadcastId) =>
                (await getTwitter()).fetchBroadcast(broadcastId),
            fetchTweet: async (tweetId, params) =>
                (await getTwitter()).fetchTweet(tweetId, params),
            fetchUserProfileByUsername: async (username, params) =>
                (await getTwitter()).fetchUserProfileByUsername(
                    username,
                    params,
                ),
            resolveTcoUrl: async (url) =>
                (await getTwitter()).resolveTcoUrl(url),
            fetchPublicXUserProfileByUsername: async (username, params) =>
                (await getTwitter()).fetchPublicXUserProfileByUsername(
                    username,
                    params,
                ),
            fetchPublicXUserProfileByUserId: async (userId, params) =>
                (await getTwitter()).fetchPublicXUserProfileByUserId(
                    userId,
                    params,
                ),
            fetchAuthenticatedUserProfile: async (params) =>
                (await getTwitter()).fetchAuthenticatedUserProfile(params),
            fetchRemoteImageAsset: async (sourceUrl) =>
                (await getTwitter()).fetchRemoteImageAsset(sourceUrl),
        } satisfies TwitterServiceInterface,
        facebook: {
            fetchPost: async (postUrl) =>
                (await getFacebook()).fetchPost(postUrl),
            fetchRemoteAsset: async (sourceUrl) =>
                (await getFacebook()).fetchRemoteAsset(sourceUrl),
        } satisfies FacebookServiceInterface,
        instagram: {
            fetchContent: async (contentUrl) =>
                (await getInstagram()).fetchContent(contentUrl),
            fetchProfile: async (username) =>
                (await getInstagram()).fetchProfile(username),
            fetchRemoteAsset: async (sourceUrl) =>
                (await getInstagram()).fetchRemoteAsset(sourceUrl),
        } satisfies InstagramServiceInterface,
        tiktok: {
            fetchPostDetail: async (videoId) =>
                (await getTiktok()).fetchPostDetail(videoId),
            fetchRemoteAsset: async (sourceUrl) =>
                (await getTiktok()).fetchRemoteAsset(sourceUrl),
            fetchSubtitle: async (subtitleUrl) =>
                (await getTiktok()).fetchSubtitle(subtitleUrl),
        } satisfies TiktokServiceInterface,
        rumble: {
            fetchVideo: socialContentProvider.fetchVideo,
            fetchChannel: socialContentProvider.fetchChannel,
        } satisfies RumbleServiceInterface,
        reddit: {
            fetchRedditPost: async (permalink) =>
                (await getReddit()).fetchRedditPost(permalink),
            fetchPostByUrl: async (postUrl) =>
                (await getReddit()).fetchPostByUrl(postUrl),
            fetchSubredditByName: async (name) =>
                (await getReddit()).fetchSubredditByName(name),
            resolveShareUrl: async (url) =>
                (await getReddit()).resolveShareUrl(url),
            fetchRemoteAsset: async (sourceUrl) =>
                (await getReddit()).fetchRemoteAsset(sourceUrl),
            resolveVideoAudioFileUrl: async (videoUrl) =>
                (await getReddit()).resolveVideoAudioFileUrl(videoUrl),
        } satisfies RedditServiceInterface,
        stripe: createLazyStripeService({
            secretKey: stripeConfig.secretKey,
            getStripe,
        }),
        revenueCat: {
            getCustomerState: async (appUserId) =>
                (await getRevenueCat()).getCustomerState(appUserId),
        } satisfies RevenueCatServiceInterface,
        scrapers: {
            fetchJSON: async <T>(urlToScrape: string) =>
                socialContentProvider.fetchJSON<T>(urlToScrape),
        } satisfies ScraperServiceInterface,
        airtable: {
            createOrUpdateUser: async (user) =>
                (await getAirtable()).createOrUpdateUser(user),
        } satisfies AirtableServiceInterface,
        featurebase: {
            upsertContact: async (contact) =>
                (await getFeaturebase()).upsertContact(contact),
        } satisfies FeaturebaseServiceInterface,
        assemblyAI: {
            transcribeAudioFile: async (audioUrl, options) =>
                getAssemblyAI().transcribeAudioFile(audioUrl, options),
            transcribeAudioBuffer: async (audioBuffer, options) =>
                getAssemblyAI().transcribeAudioBuffer(audioBuffer, options),
            getTranscriptStatus: async (transcriptId) =>
                getAssemblyAI().getTranscriptStatus(transcriptId),
        } satisfies AssemblyAIServiceInterface,
        mediaTranscription: {
            transcribeMediaUrl: async (url, options) =>
                (await getMediaTranscription()).transcribeMediaUrl(
                    url,
                    options,
                ),
            transcribeMediaBytes: async (media, options) =>
                (await getMediaTranscription()).transcribeMediaBytes(
                    media,
                    options,
                ),
        } satisfies MediaTranscriptionServiceInterface,
        xaiSpeechToText: {
            transcribeMediaUrl: async (url, options) =>
                (await getXaiSpeechToText()).transcribeMediaUrl(url, options),
        } satisfies XaiSpeechToTextServiceInterface,
        twitterBot: {
            getWebhookCrcResponseToken: (crcToken) =>
                getTwitterBot().getWebhookCrcResponseToken(crcToken),
            verifyWebhookSignature: (rawBody, signatureHeader) =>
                getTwitterBot().verifyWebhookSignature(
                    rawBody,
                    signatureHeader,
                ),
            createPost: (params) => getTwitterBot().createPost(params),
        },
        sharingInvites: {
            sendInviteSignInOtp: async (params) =>
                getSharingInvites().sendInviteSignInOtp(params),
        } satisfies SharingInviteServiceInterface,
        pdfIngestionRunner: new PdfIngestionRunnerService({
            serviceUrl:
                (
                    getEnv('PDF_INGESTION_WORKER_URL') ||
                    getEnv('BACKGROUND_WORKERS_URL') ||
                    (isEmulator() ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : '')
                ).trim() || resolveLocalPdfIngestionWorkerUrl(),
            authToken: getEnv('BACKGROUND_WORKER_SERVICE_TOKEN'),
        }),
        autoTaggingBackfillRunner: new AutoTaggingBackfillRunnerService({
            serviceUrl:
                getEnv('AUTO_TAGGING_BACKFILL_WORKER_URL') ||
                getEnv('BACKGROUND_WORKERS_URL') ||
                (isEmulator() ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : ''),
            authToken: getEnv('BACKGROUND_WORKER_SERVICE_TOKEN'),
        }),
        saveContentBulkImportRunner: new HttpSaveContentBulkImportRunnerService(
            {
                serviceUrl:
                    (
                        getEnv('SAVE_CONTENT_BULK_IMPORT_WORKER_URL') ||
                        getEnv('BACKGROUND_WORKERS_URL') ||
                        (isEmulator()
                            ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL
                            : '')
                    ).trim() || resolveLocalBackgroundWorkersUrl(),
                authToken: getEnv('BACKGROUND_WORKER_SERVICE_TOKEN'),
            },
        ),
        mediaTranscriptionRunner: new HttpMediaTranscriptionRunnerService({
            serviceUrl:
                (
                    getEnv('MEDIA_TRANSCRIPTION_WORKER_URL') ||
                    getEnv('BACKGROUND_WORKERS_URL') ||
                    (isEmulator() ? DEFAULT_LOCAL_BACKGROUND_WORKERS_URL : '')
                ).trim() || resolveLocalBackgroundWorkersUrl(),
            authToken: getEnv('BACKGROUND_WORKER_SERVICE_TOKEN'),
        }),
        providerRuntime: createProviderRuntimeService(),
        books: {
            searchOpenLibrary: async (params) =>
                (await getBooks()).searchOpenLibrary(params),
            searchOpenLibraryAuthors: async (params) =>
                (await getBooks()).searchOpenLibraryAuthors(params),
            fetchBookCover: async (sourceUrl) =>
                (await getBooks()).fetchBookCover(sourceUrl),
        } satisfies BooksServiceInterface,
    }
}
