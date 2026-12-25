import { Effect } from "effect";
import { attempt } from "../utils/attempt";
import { getMemexWebAppOrigin } from "../utils/web-app-origin";
import { EdgeRuntimeService } from "../services/edge-runtime-service";
import { XCredentialSetupService } from "../../twitter/services/x-credential-setup-service";
import { resolveFunctionsEndpoint } from "@app/common/features/core/utils/instance/function-endpoint";
import {
  createLazyOpenRouter,
  createLazyOpenRouterChat,
  createLazyOpenRouterEmbeddings,
  createOpenRouter,
  createOpenRouterChatService,
  createOpenRouterEmbeddingService,
} from "./create-open-router";
import { TypeSafeService } from "../../typesafe/services/type-safe-service";
import { createAdminDatabaseClient } from "./admin-database-client";
import { XTwitterBotService } from "../../twitter-bot/services/x-twitter-bot-service";
import { InstanceAuthSharingInviteService } from "../../sharing/services/instance-auth-sharing-invite-service";
import type { AirtableServiceInterface } from "../../airtable/types";
import { createLazyStripeService } from "./stripe-lazy-proxy";
import type { RevenueCatServiceInterface } from "../../entitlements/services/types";
import type { ScraperServiceInterface } from "../../scrapers/types";
import type { RumbleServiceInterface } from "../../rumble/types";
import { YoutubeService } from "../../youtube/services/youtube-service";
import type { SharingInviteServiceInterface } from "../../sharing/services/types";
import type { BooksServiceInterface } from "../../books/types";
import { createProviderRuntimeService } from "./provider-runtime-service";
import { providerResponseTape } from "./provider-response-tape";
import {
  createFacebookService,
  createInstagramService,
  createRedditService,
  createTiktokService,
  createTwitterService,
  createXOwnKeysRequests,
  createYoutubeChannelService,
  createYoutubeTranscriptService,
} from "./create-social-services";
import {
  createAssemblyAIService,
  createMediaTranscriptionService,
  createXaiSpeechToTextService,
} from "./create-transcription-services";
import {
  createAutoTaggingBackfillRunnerService,
  createMediaTranscriptionRunnerService,
  createNamedEntityIndexingRunnerService,
  createPdfIngestionRunnerService,
  createSaveContentBulkImportRunnerService,
} from "./create-worker-runner-services";
import { getSharedWorkOwnershipService } from "./work-ownership";
import { EmojiDataService } from "../../emoji-data/services/emoji-data-service";
import { KindleClippingsService } from "../../kindle-clippings/services/kindle-clippings-service";
import { CloudFunctionService } from "../services/cloud-function-service";
import { LinkedInService } from "../../linkedIn/services/linkedin-service";
import { SafeOutboundRequestService } from "../services/safe-outbound-request-service";
import { FaviconDiscoveryService } from "@app/common/features/favicons/services/favicon-discovery-service";
import {
  fetchRemoteRasterImageEffect,
  RemoteImageService,
} from "../../images/services/remote-image-service";
import { backendLogger } from "./backend-logger";
import { SocialService } from "../../social/services/social-service";
import { createImagesService } from "./create-images-service";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { parseContentEmbeddingConcurrency } from "../../search/utils/content-embedding-concurrency";
import { PostgrestSearchService } from "../../search/services/postgrest-search-service";
import { AuthService } from "../../auth/services/auth-service";
import { AuthAdminService } from "../../auth/services/auth-admin-service";
import { createInstanceAuthRequest } from "../../auth/utils/instance-auth";
import { resolveApiRouting } from "../utils/api-routing";
import { ContentEnrichmentService } from "../../content-enrichment/services/content-enrichment-service";
import { UsersService } from "../../users/services/users-service";
import { FetchPageInteractionsService } from "../../page-interactions/services/fetch-page-interactions-service";
import {
  createFirebaseIdToken,
  createServiceAccountAccessToken,
  MemexV1FirestoreSource,
  parseMemexV1ServiceAccount,
} from "../../memex-v1-migration/utils/source";
import { MEMEX_V1_FIREBASE_PROJECT_ID } from "../../memex-v1-migration/types";
import { resolveSocialContentProviderConfig } from "../../social-content/utils/provider-config";
import { SocialContentProviderService } from "../../social-content/services/social-content-provider-service";
import { wrapLinkedInService } from "../../social-content/utils/linkedin";
import { getEnv, isEmulator, isTestMode, requireEnv } from "../utils/env";
import { memoizeAsyncFactory, memoizeSyncFactory } from "../utils/lazy";
import type { BackendServicesModules } from "../types";
import type { BackendDatabaseClient } from "../database/database";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import { BackendSentryService } from "../../error-handling/services/backend-sentry-service";
import { createRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import {
  getFirstConfiguredEnvValue,
  getPositiveIntegerEnvValue,
  readFirecrawlConfig,
} from "./backend-services-helpers";
import type { FeaturebaseServiceInterface } from "../../featurebase/services/types";
function resolveStripeConfig(): {
  secretKey: string;
} {
  return {
    secretKey: getFirstConfiguredEnvValue(["STRIPE_SECRET_KEY"]) ?? "",
  };
}

async function createStripeService(config?: {
  secretKey: string;
  logger: BackendServicesModules["logger"];
}) {
  const { StripeService } =
    await import("../../entitlements/services/stripe-service.js");
  const { secretKey } = config ?? resolveStripeConfig();
  return new StripeService({
    secretKey,
    webAppOrigin: getMemexWebAppOrigin(),
    logger: config?.logger ?? backendLogger,
  });
}

const FAVICON_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export function createBackendServices(options?: {
  db?: BackendDatabaseClient;
  authFetch?: typeof globalThis.fetch;
  contentEnrichmentFetch?: typeof globalThis.fetch;
  memexV1Source?: BackendServicesModules["memexV1Source"];
}): BackendServicesModules {
  const logger = backendLogger;
  const db = options?.db ?? createAdminDatabaseClient({ logger });
  const safeOutboundRequests = new SafeOutboundRequestService(
    globalThis.fetch.bind(globalThis),
  );
  const pageInteractions = new FetchPageInteractionsService({
    fetch: globalThis.fetch.bind(globalThis),
    logger,
    firecrawl: readFirecrawlConfig(),
    fetchOutboundResponse: (url, options) =>
      runBoundaryEffect(safeOutboundRequests.fetchResponseEffect(url, options)),
  });
  const firebaseServiceAccountJson = getEnv("V1_FIREBASE_SERVICE_ACCOUNT_JSON");
  const firebaseApiKey = getEnv("V1_FIREBASE_API_KEY");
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
  );
  const nodeEnv = getEnv("NODE_ENV");
  const sentryEnabled =
    !isTestMode() && Boolean(getEnv("SENTRY_DSN")) && nodeEnv !== "test";
  const backendSentry = new BackendSentryService({
    dsn: getEnv("SENTRY_DSN"),
    isEnabled: () => sentryEnabled,
    getEnvironment: () => nodeEnv || "production",
  });
  const socialContentProviderConfig = resolveSocialContentProviderConfig(
    (key) => getEnv(key),
  );
  const socialContentProvider = new SocialContentProviderService({
    config: socialContentProviderConfig,
    responseTape: providerResponseTape,
  });
  const acquireSocialContent = socialContentProvider.acquire.bind(
    socialContentProvider,
  );
  const acquireSocialContentEffect = socialContentProvider.acquireEffect.bind(
    socialContentProvider,
  );
  const twitterBotRequestTimeoutMs = getPositiveIntegerEnvValue(
    "TWITTER_BOT_REQUEST_TIMEOUT_MS",
  );

  const openRouterRequestTimeoutMs = getPositiveIntegerEnvValue(
    "OPEN_ROUTER_REQUEST_TIMEOUT_MS",
  );
  const getOpenRouterChat = memoizeSyncFactory(() =>
    createOpenRouterChatService({
      requestTimeoutMs: openRouterRequestTimeoutMs,
    }),
  );
  const getOpenRouterEmbeddings = memoizeSyncFactory(() =>
    createOpenRouterEmbeddingService({
      requestTimeoutMs: openRouterRequestTimeoutMs,
    }),
  );
  const getOpenRouter = memoizeSyncFactory(() =>
    createOpenRouter({
      db,
      openRouterChat: getOpenRouterChat(),
      openRouterEmbeddings: getOpenRouterEmbeddings(),
    }),
  );
  const getTwitterBot = memoizeSyncFactory(
    () =>
      new XTwitterBotService({
        logger: backendLogger,
        webhookSecret: getEnv("TWITTER_BOT_WEBHOOK_SECRET"),
        apiKey: getEnv("TWITTER_BOT_API_KEY"),
        apiKeySecret: getEnv("TWITTER_BOT_API_KEY_SECRET"),
        accessToken: getEnv("TWITTER_BOT_ACCESS_TOKEN"),
        accessTokenSecret: getEnv("TWITTER_BOT_ACCESS_TOKEN_SECRET"),
        apiBaseUrl: getEnv("TWITTER_BOT_API_BASE_URL"),
        dryRun: getEnv("TWITTER_BOT_DRY_RUN") === "true",
        requestTimeoutMs: twitterBotRequestTimeoutMs,
      }),
  );
  const stripeConfig = resolveStripeConfig();
  const getStripe = memoizeAsyncFactory(() =>
    createStripeService({ ...stripeConfig, logger: backendLogger }),
  );
  const getRevenueCat = memoizeAsyncFactory(async () => {
    const { RevenueCatService } =
      await import("../../entitlements/services/revenue-cat-service.js");
    return new RevenueCatService({
      apiKey: getEnv("REVENUECAT_SECRET_API_KEY"),
    });
  });
  const airtableIsEmulator = isEmulator();
  const getAirtable = memoizeAsyncFactory(async () => {
    const { AirtableService } =
      await import("../../airtable/services/airtable-service.js");
    return new AirtableService({
      apiKey: getEnv("AIRTABLE_API_KEY"),
      baseId: getEnv("AIRTABLE_BASE_ID"),
      tableId: getEnv("AIRTABLE_TABLE_ID"),
      isEmulator: airtableIsEmulator,
    });
  });
  const getFeaturebase = memoizeAsyncFactory(async () => {
    const { FeaturebaseService } =
      await import("../../featurebase/services/featurebase-service.js");
    return new FeaturebaseService({
      apiKey: getEnv("FEATUREBASE_API_KEY"),
    });
  });
  const getSharingInvites = memoizeSyncFactory(
    () =>
      new InstanceAuthSharingInviteService({
        request: createInstanceAuthRequest({
          origin: resolveApiRouting(getEnv).authUrl,
          key: requireEnv("MEMEX_AUTH_KEY"),
          fetch: options?.authFetch,
        }),
      }),
  );
  const getBooks = memoizeAsyncFactory(async () => {
    const { GoogleBooksService } =
      await import("../../books/services/google-books-service.js");
    return new GoogleBooksService({
      fetch: globalThis.fetch.bind(globalThis),
      outbound: safeOutboundRequests,
    });
  });

  const configuredPublicOrigin = getEnv("MEMEX_PUBLIC_ORIGIN");
  const publicOrigin = configuredPublicOrigin.trim().replace(/\/+$/, "");
  const contentEnrichmentFetch =
    options?.contentEnrichmentFetch ?? globalThis.fetch.bind(globalThis);
  const contentEnrichmentOutbound = new SafeOutboundRequestService(
    contentEnrichmentFetch,
  );
  const runtimeConfig = createRuntimeConfig({
    environment: {
      useEmulator: getEnv("VITE_USE_EMULATOR"),
      mode: getEnv("MODE"),
      publicOrigin:
        publicOrigin || (isEmulator() ? undefined : HOSTED_MEMEX_PUBLIC_ORIGIN),
      isVitest: getEnv("VITEST"),
      vitestPoolId: getEnv("VITEST_POOL_ID"),
      vitestWorkerId: getEnv("VITEST_WORKER_ID"),
      nodeEnv,
    },
    localPublicImageFunctionBaseUrl: "http://localhost:54321",
  });

  const functionsUrl = getEnv("MEMEX_FUNCTIONS_URL");
  return {
    logger,
    runtimeConfig,
    contentEmbeddingConcurrency: parseContentEmbeddingConcurrency(
      getEnv("CONTENT_EMBEDDING_CONCURRENCY"),
    ),
    workOwnership: getSharedWorkOwnershipService(backendSentry),
    crypto: new CryptoService(globalThis.crypto),
    backendSentry,
    xCredentialSetup: new XCredentialSetupService({
      encryptionKey: getEnv("OPENROUTER_KEY_ENCRYPTION_KEY"),
    }),
    social: new SocialService({
      fetchRasterImage: (sourceUrl, options) =>
        runBoundaryEffect(
          fetchRemoteRasterImageEffect(
            safeOutboundRequests,
            sourceUrl,
            options,
          ),
        ),
    }),
    images: createImagesService({
      fetch: globalThis.fetch.bind(globalThis),
      outbound: safeOutboundRequests,
    }),
    search: new PostgrestSearchService({
      fetch: globalThis.fetch.bind(globalThis),
    }),
    auth: new AuthService({
      fetch: globalThis.fetch.bind(globalThis),
    }),
    authAdmin: new AuthAdminService({ fetch: options?.authFetch }),
    contentEnrichment: new ContentEnrichmentService({
      fetch: contentEnrichmentFetch,
      fetchRasterImage: (sourceUrl, options) =>
        runBoundaryEffect(
          fetchRemoteRasterImageEffect(
            contentEnrichmentOutbound,
            sourceUrl,
            options,
          ),
        ),
      imageOptimization: {
        publicOrigin: configuredPublicOrigin || HOSTED_MEMEX_PUBLIC_ORIGIN,
        baseUrl:
          getEnv("IMAGE_CONVERSION_SERVICE_URL") ||
          getEnv("MEDIA_IMAGE_CONVERSION_SERVICE_URL") ||
          getEnv("MEDIA_TRANSCRIPTION_SERVICE_URL"),
        useLocalService: isEmulator(),
        token: getEnv("MEDIA_TRANSCRIPTION_SERVICE_TOKEN"),
      },
    }),
    users: new UsersService({ fetch: globalThis.fetch.bind(globalThis) }),
    pageInteractions,
    edgeRuntime: new EdgeRuntimeService(),
    get memexV1Source() {
      return options?.memexV1Source ?? getMemexV1Source();
    },
    cloudFunctions: new CloudFunctionService({
      db,
      fetch: globalThis.fetch.bind(globalThis),
      baseUrl: resolveFunctionsEndpoint(getEnv("MEMEX_API_URL"), functionsUrl),
      serviceRoleKey: getEnv("MEMEX_SERVICE_ROLE_KEY"),
    }),
    linkedIn: wrapLinkedInService({
      acquire: acquireSocialContentEffect,
      config: socialContentProviderConfig,
      currentProviderMode: providerResponseTape.currentProviderMode,
      direct: new LinkedInService({ outbound: safeOutboundRequests }),
    }),
    safeOutboundRequests,
    remoteImages: new RemoteImageService({
      outbound: safeOutboundRequests,
      logger,
    }),
    kindleClippings: new KindleClippingsService({
      fetch: globalThis.fetch.bind(globalThis),
    }),
    emojiData: new EmojiDataService({
      fetch: globalThis.fetch.bind(globalThis),
    }),
    faviconDiscovery: new FaviconDiscoveryService({
      fetchFn: (url, init) =>
        runBoundaryEffect(
          safeOutboundRequests.fetchResponseEffect(url, {
            allowedProtocols: ["https:"],
            method: init.method === "HEAD" ? "HEAD" : "GET",
            headers: init.headers,
            signal: init.signal ?? undefined,
            maxResponseBytes: FAVICON_MAX_RESPONSE_BYTES,
          }),
        ),
    }),
    typeSafe: new TypeSafeService({
      apiKey: getEnv("TYPESAFE_API_KEY"),
      model: getEnv("TYPESAFE_MODEL").trim() || undefined,
      requestTimeoutMs: getPositiveIntegerEnvValue(
        "TYPESAFE_REQUEST_TIMEOUT_MS",
      ),
      onRetry: (error, attempt) =>
        backendSentry.captureException(error, {
          context: "typesafe-evaluation-retry",
          extras: { status: error.status, attempt },
        }),
    }),
    openRouter: createLazyOpenRouter(getOpenRouter),
    openRouterChat: createLazyOpenRouterChat(getOpenRouterChat),
    openRouterEmbeddings: createLazyOpenRouterEmbeddings(
      getOpenRouterEmbeddings,
    ),
    youtubeTranscripts: createYoutubeTranscriptService(socialContentProvider),
    youtubeChannels: createYoutubeChannelService(socialContentProvider),
    youtube: new YoutubeService({ fetch: globalThis.fetch.bind(globalThis) }),
    xOwnKeys: createXOwnKeysRequests(),
    twitter: createTwitterService(socialContentProvider),
    facebook: createFacebookService(acquireSocialContentEffect),
    instagram: createInstagramService(acquireSocialContentEffect),
    tiktok: createTiktokService(acquireSocialContent),
    rumble: {
      fetchVideo: socialContentProvider.fetchVideo,
      fetchChannel: socialContentProvider.fetchChannel,
    } satisfies RumbleServiceInterface,
    reddit: createRedditService({
      acquire: acquireSocialContent,
      config: socialContentProviderConfig,
    }),
    stripe: createLazyStripeService({
      secretKey: stripeConfig.secretKey,
      getStripe,
    }),
    revenueCat: {
      getCustomerState: (appUserId) =>
        attempt(getRevenueCat).pipe(
          Effect.flatMap((service) => service.getCustomerState(appUserId)),
        ),
    } satisfies RevenueCatServiceInterface,
    scrapers: {
      fetchJSON: async <T>(urlToScrape: string) =>
        socialContentProvider.fetchJSON<T>(urlToScrape),
    } satisfies ScraperServiceInterface,
    airtable: {
      createOrUpdateUser: (user) =>
        attempt(getAirtable).pipe(
          Effect.flatMap((airtable) => airtable.createOrUpdateUser(user)),
        ),
    } satisfies AirtableServiceInterface,
    featurebase: {
      upsertContact: (contact) =>
        attempt(getFeaturebase).pipe(
          Effect.flatMap((featurebase) => featurebase.upsertContact(contact)),
        ),
    } satisfies FeaturebaseServiceInterface,
    assemblyAI: createAssemblyAIService(),
    mediaTranscription: createMediaTranscriptionService(logger),
    xaiSpeechToText: createXaiSpeechToTextService(),
    twitterBot: {
      getWebhookCrcResponseToken: (crcToken) =>
        getTwitterBot().getWebhookCrcResponseToken(crcToken),
      verifyWebhookSignature: (rawBody, signatureHeader) =>
        getTwitterBot().verifyWebhookSignature(rawBody, signatureHeader),
      createPost: (params) => getTwitterBot().createPost(params),
    },
    sharingInvites: {
      sendInviteSignInOtp: async (params) =>
        getSharingInvites().sendInviteSignInOtp(params),
    } satisfies SharingInviteServiceInterface,
    pdfIngestionRunner: createPdfIngestionRunnerService(),
    autoTaggingBackfillRunner: createAutoTaggingBackfillRunnerService(),
    saveContentBulkImportRunner: createSaveContentBulkImportRunnerService(),
    mediaTranscriptionRunner: createMediaTranscriptionRunnerService(),
    namedEntityIndexingRunner: createNamedEntityIndexingRunnerService(),
    providerRuntime: createProviderRuntimeService(),
    books: {
      searchOpenLibrary: (params) =>
        attempt(getBooks).pipe(
          Effect.flatMap((books) => books.searchOpenLibrary(params)),
        ),
      searchOpenLibraryAuthors: (params) =>
        attempt(getBooks).pipe(
          Effect.flatMap((books) => books.searchOpenLibraryAuthors(params)),
        ),
      fetchBookCover: (sourceUrl) =>
        attempt(getBooks).pipe(
          Effect.flatMap((books) => books.fetchBookCover(sourceUrl)),
        ),
    } satisfies BooksServiceInterface,
  };
}
