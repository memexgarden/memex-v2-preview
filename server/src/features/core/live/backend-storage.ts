import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { getEnv, isTestMode } from "../utils/env";
import { OpenRouterCredentialStore } from "@app/common/features/entitlements/utils/open-router-credentials";
import { ProviderCredentialCryptoService } from "@app/common/features/provider-credentials/services/provider-credential-crypto-service";
import { maskOpenRouterApiKey } from "@app/common/features/core/utils/settings/open-router-key-status";
import { maskElevenLabsApiKey } from "@app/common/features/transcription/utils/elevenlabs-credentials";
import { ElevenLabsCredentialStorage } from "../../transcription/storage/eleven-labs-credential-storage";
import { createPageInteractionsStorage } from "./create-page-interactions-storage";
import { createProviderCredentials } from "./create-provider-credentials";
import { AIModelCatalogStorage } from "../../ai-model-catalog/storage/ai-model-catalog-storage";
import type { BackendDatabaseClient } from "../database/database";
import type { BackendStorageModules } from "../types";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { FaviconStorage as FaviconFetcherStorage } from "@app/common/features/favicons/storage/favicon-storage";
import { MediaTranscriptionStorage } from "@app/common/features/media-transcription/storage/media-transcription-storage";
import { PageInteractionsObjectStorage } from "../../page-interactions/storage/page-interactions-object-storage";
import { CommonStorageModuleDeps } from "@app/common/features/core/database/types";
import { SharingStorage } from "../../sharing/storage/sharing-storage";
import { ViewsStorage } from "../../views/storage/views-storage";
import { BookStorage } from "../../books/storage/book-storage";
import { ChatThreadIndexingStorage } from "../../search/storage/chat-thread-indexing-storage";
import { SearchStorage } from "../../search/storage/search-storage";
import { SearchViewKeywordsStorage } from "../../search/storage/search-view-keywords-storage";
import { createDirectSearchQueries } from "../../search/utils/pg-direct";
import { BackendSentryService } from "../../error-handling/services/backend-sentry-service";
import { QueryTrackingStorage } from "../../query-tracking/storage/query-tracking-storage";
import { AnnotationsStorage } from "../../annotations/storage/annotations-storage";
import { FacebookStorage } from "../../facebook/storage/facebook-storage";
import { InstagramStorage } from "../../instagram/storage/instagram-storage";
import { LinkedInStorage } from "../../linkedIn/storage/linkedin-storage";
import { YoutubeStorage } from "../../youtube/storage/youtube-storage";
import { RedditStorage } from "../../reddit/storage/reddit-storage";
import { TiktokStorage } from "../../tiktok/storage/tiktok-storage";
import { EntitlementsStorage } from "../../entitlements/storage/entitlements-storage";
import { SocialStorage } from "../../social/storage/social-storage";
import { SettingsStorage } from "../../settings/storage/settings-storage";
import { ImagesStorage } from "../../images/storage/images-storage";
import { AuthStorage } from "../../auth/storage/auth-storage";
import { ContentEnrichmentStorage } from "../../content-enrichment/storage/content-enrichment-storage";
import { UsersStorage as FeatureUsersStorage } from "../../users/storage/users-storage";
import { TwitterStorage } from "../../twitter/storage/twitter-storage";
import { XDeveloperCredentialStorage } from "../../twitter/storage/x-developer-credential-storage";
import { ContentProcessingStorage } from "../../content-processing/storage/content-processing-storage";
import { McpServerStorage } from "../../mcp-server/storage/mcp-server-storage";
import { MemexServicesStorage } from "../../memex-services/storage/memex-services-storage";
import { NamedEntitiesStorage } from "../../named-entities/storage/named-entities-storage";
import { NamedEntityIndexingStorage } from "../../named-entities/storage/named-entity-indexing-storage";
import {
  DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION,
  QdrantNamedEntitiesStorage,
  type QdrantNamedEntitiesConfig,
} from "../../named-entities/storage/qdrant-named-entities-storage";
import { TwitterBotStorage } from "../../twitter-bot/storage/twitter-bot-storage";
import { AutoTaggingStorage } from "../../auto-tagging/storage/auto-tagging-storage";
import { AIChatStorage } from "@app/common/features/ai-chat/storage/ai-chat-storage";
import { TagPickerStorage } from "@app/common/features/tag-picker/storage/tag-picker-storage";
import type { ObjectStorageAccess } from "../../object-storage/types";
import { ContentBodyStorage } from "../../content-bodies/storage/content-body-storage";
import { ContentFetchStorage } from "../../content-api/storage/content-fetch-storage";

const directSearchSentry = new BackendSentryService({
  dsn: getEnv("SENTRY_DSN"),
  isEnabled: () =>
    Boolean(getEnv("SENTRY_DSN")) &&
    !isTestMode() &&
    process.env.NODE_ENV !== "test",
  getEnvironment: () => process.env.NODE_ENV || "production",
});
const directSearchQueries = createDirectSearchQueries((error, context) =>
  directSearchSentry.captureException(error, { context }),
);

interface BackendStorageDeps extends ObjectStorageAccess {
  initDb: () => unknown; // For backward compatibility during migration
  db: BackendDatabaseClient;
  getServerTimestamp: () => number;
  /** False for storage that outlives a request: profiles change meanwhile. */
  keepUserProfiles?: boolean;
}

export function createBackendStorage(
  deps: BackendStorageDeps &
    Pick<BackendStorageModules, "searchQdrant" | "xSync">,
): BackendStorageModules {
  const logger = new ConsoleLoggerService({ minLevel: "info" });
  const openRouterCrypto = new ProviderCredentialCryptoService({
    encryptionKey: getEnv("OPENROUTER_KEY_ENCRYPTION_KEY"),
    encryptionKeyName: "OPENROUTER_KEY_ENCRYPTION_KEY",
  });
  const commonDeps = {
    storage: deps.db,
    getServerTimestamp: deps.getServerTimestamp,
  } satisfies CommonStorageModuleDeps;
  const qdrantNamedEntities = createDefaultQdrantNamedEntitiesStorage();
  const contentBodies = new ContentBodyStorage({
    objectStorage: deps.objectStorage,
    openObjectReads: deps.openObjectReads,
  });

  const entitlements = new EntitlementsStorage({ db: deps.db, logger });
  return {
    xSync: deps.xSync,
    annotations: new AnnotationsStorage({ db: deps.db }),
    queryTracking: new QueryTrackingStorage({ db: deps.db }),
    user: new UsersStorage({
      ...commonDeps,
      keepProfiles: deps.keepUserProfiles,
    }),
    faviconFetcher: new FaviconFetcherStorage({
      uploadObject: (params) => deps.objectStorage.upload(params),
    }),
    mediaTranscriptions: new MediaTranscriptionStorage(commonDeps),
    pageInteractions: createPageInteractionsStorage({
      db: deps.db,
      getServerTimestamp: deps.getServerTimestamp,
      contentBodies,
    }),
    pageInteractionObjects: new PageInteractionsObjectStorage({
      objectStorage: deps.objectStorage,
      openObjectReads: deps.openObjectReads,
    }),
    contentBodies,
    contentFetches: new ContentFetchStorage({
      uploadObject: (params) => deps.objectStorage.upload(params),
    }),
    sharing: new SharingStorage({ db: deps.db }),
    views: new ViewsStorage({ db: deps.db }),
    books: new BookStorage({
      db: deps.db,
      objectStorage: deps.objectStorage,
    }),
    facebook: new FacebookStorage(deps),
    instagram: new InstagramStorage(deps),
    linkedIn: new LinkedInStorage(deps),
    youtube: new YoutubeStorage({
      db: deps.db,
      objectStorage: deps.objectStorage,
      contentBodies,
    }),
    reddit: new RedditStorage(deps),
    tiktok: new TiktokStorage(deps),
    entitlements,
    elevenLabsCredentials: new ElevenLabsCredentialStorage({
      credentials: createProviderCredentials({
        db: deps.db,
        crypto: openRouterCrypto,
        provider: "elevenlabs",
        createKeyHint: maskElevenLabsApiKey,
      }),
    }),
    social: new SocialStorage(deps),
    images: new ImagesStorage({
      db: deps.db,
      objectStorage: deps.objectStorage,
      openObjectReads: deps.openObjectReads,
    }),
    auth: new AuthStorage({
      db: deps.db,
      uploadObject: (params) => deps.objectStorage.upload(params),
    }),
    contentEnrichment: new ContentEnrichmentStorage({
      db: deps.db,
      objectStorage: deps.objectStorage,
    }),
    users: new FeatureUsersStorage({
      downloadObject: (params) => deps.objectStorage.download(params),
      moveObject: (params) => deps.objectStorage.move(params),
      uploadObject: (params) => deps.objectStorage.upload(params),
    }),
    twitter: new TwitterStorage(deps),
    twitterCredentials: new XDeveloperCredentialStorage({
      credentials: createProviderCredentials({
        db: deps.db,
        crypto: openRouterCrypto,
        provider: "x",
        createKeyHint: () => null,
      }),
    }),
    contentProcessing: new ContentProcessingStorage({ db: deps.db }),
    mcpServer: new McpServerStorage({ db: deps.db }),
    memexServices: new MemexServicesStorage({ db: deps.db }),
    settings: new SettingsStorage({ db: deps.db }),
    namedEntities: new NamedEntitiesStorage({ db: deps.db }),
    namedEntitiesIndexing: new NamedEntityIndexingStorage({ db: deps.db }),
    namedEntitiesQdrant: qdrantNamedEntities,
    twitterBot: new TwitterBotStorage(deps),
    autoTagging: new AutoTaggingStorage({ db: deps.db }),
    aiBilling: entitlements,
    aiModelCatalog: new AIModelCatalogStorage({ db: deps.db }),
    openRouterCredentials: new OpenRouterCredentialStore({
      db: deps.db,
      crypto: openRouterCrypto,
      credentials: createProviderCredentials({
        db: deps.db,
        crypto: openRouterCrypto,
        provider: "openrouter",
        createKeyHint: maskOpenRouterApiKey,
      }),
    }),
    search: new SearchStorage({
      db: deps.db,
      directQueries: directSearchQueries,
    }),
    searchViewKeywords: new SearchViewKeywordsStorage({ db: deps.db }),
    chatThreadIndexing: new ChatThreadIndexingStorage({ db: deps.db }),
    searchQdrant: deps.searchQdrant,
    tagPicker: new TagPickerStorage(commonDeps),
    aiChat: new AIChatStorage({ storage: deps.db }),
  };
}

export function createQdrantNamedEntitiesStorage(
  config: Omit<QdrantNamedEntitiesConfig, "memoryMode">,
): QdrantNamedEntitiesStorage {
  return new QdrantNamedEntitiesStorage({
    ...config,
    memoryMode: getEnv("MEMEX_PERF_QDRANT_MEMORY_MODE"),
  });
}

function createDefaultQdrantNamedEntitiesStorage():
  QdrantNamedEntitiesStorage | undefined {
  const endpoint = getEnv("QDRANT_URL").trim();
  if (!endpoint) return undefined;
  const writeApiKey = getEnv("QDRANT_API_KEY").trim();
  return createQdrantNamedEntitiesStorage({
    endpoint,
    apiKey: writeApiKey || getEnv("QDRANT_READ_API_KEY"),
    collection:
      getEnv("QDRANT_NAMED_ENTITIES_COLLECTION") ||
      DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION,
    timeoutMs: 30_000,
  });
}
