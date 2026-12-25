import type { Effect } from "effect";
import { attempt } from "../utils/attempt";
import type { BackendServicesModules } from "../types";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import { createRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { createBackendServices } from "../live/backend-services";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import type { BackendDatabaseClient } from "../database/database";
import type { OpenRouterServiceInterface } from "../../open-router/types";
import { YoutubeService } from "../../youtube/services/youtube-service";
import type { SocialServiceInterface } from "../../social/types";
import { createImagesService } from "../live/create-images-service";
import { SafeOutboundRequestService } from "../services/safe-outbound-request-service";
import { LinkedInService } from "../../linkedIn/services/linkedin-service";
import type { LinkedInServiceInterface } from "../../linkedIn/types";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { extractLinkedInPostSaveDataFromHtml } from "../../linkedIn/handlers/get-linkedin-post-data";
import {
  TestStripeService,
  type TestStripeServiceOptions,
} from "../../entitlements/services/test-stripe-service";
export { TestStripeService, type TestStripeServiceOptions };
import type {
  RevenueCatCustomerState,
  RevenueCatServiceInterface,
} from "../../entitlements/services/types";
import type { ScraperServiceInterface } from "../../scrapers/types";
import type {
  BookMetadataPatch,
  BooksServiceInterface,
} from "../../books/types";
import type { BookContentEntity } from "@app/common/features/page-interactions/types";
import type {
  AirtableServiceInterface,
  AirtableUser,
} from "../../airtable/types";
import {
  TestSharingInviteService,
  type TestSharingInviteServiceOptions,
} from "../../sharing/services/test-sharing-invite-service";
import { TestPdfIngestionRunnerService } from "../../pdf-ingestion/services/test-pdf-ingestion-runner-service";
import { TestAutoTaggingBackfillRunnerService } from "../../auto-tagging/services/test-auto-tagging-backfill-runner-service";
import { TestMediaTranscriptionRunnerService } from "../../page-interactions/services/test-media-transcription-runner-service";
import { TestNamedEntityIndexingRunnerService } from "../../named-entities/services/test-named-entity-indexing-runner-service";
import { TestSaveContentBulkImportRunnerService } from "../../page-interactions/services/test-save-content-bulk-import-runner-service";
import {
  TestOpenRouterService,
  type TestOpenRouterServiceOptions,
} from "./test-open-router-service";
import {
  ONE_PIXEL_GIF_DATA_URL,
  ONE_PIXEL_PNG_BYTES,
} from "./test-service-images";
import {
  TestYoutubeChannelService,
  TestYoutubeTranscriptService,
  type TestYoutubeChannelServiceOptions,
  type TestYoutubeTranscriptServiceOptions,
} from "./test-youtube-services";
import {
  TestTwitterBotService,
  TestTwitterService,
  type TestTwitterBotServiceOptions,
  type TestTwitterServiceOptions,
} from "./test-twitter-services";
import {
  TestFacebookService,
  type TestFacebookServiceOptions,
} from "./test-facebook-service";
import {
  TestInstagramService,
  type TestInstagramServiceOptions,
} from "./test-instagram-service";
import {
  TestRedditService,
  type TestRedditServiceOptions,
} from "./test-reddit-service";
import {
  TestTiktokService,
  type TestTiktokServiceOptions,
} from "./test-tiktok-service";
import {
  TestAssemblyAIService,
  TestMediaTranscriptionService,
  TestXaiSpeechToTextService,
  type TestAssemblyAIServiceOptions,
  type TestMediaTranscriptionServiceOptions,
  type TestXaiSpeechToTextServiceOptions,
} from "./test-transcription-services";
import type {
  FeaturebaseContact,
  FeaturebaseServiceInterface,
} from "../../featurebase/services/types";

export type TestBackendServiceOverrides = {
  openRouter?: TestOpenRouterServiceOptions;
  youtubeTranscripts?: TestYoutubeTranscriptServiceOptions;
  youtubeChannels?: TestYoutubeChannelServiceOptions;
  twitter?: TestTwitterServiceOptions;
  facebook?: TestFacebookServiceOptions;
  instagram?: TestInstagramServiceOptions;
  tiktok?: TestTiktokServiceOptions;
  reddit?: TestRedditServiceOptions;
  scrapers?: TestScraperServiceOptions;
  airtable?: TestAirtableServiceOptions;
  featurebase?: TestFeaturebaseServiceOptions;
  assemblyAI?: TestAssemblyAIServiceOptions;
  mediaTranscription?: TestMediaTranscriptionServiceOptions;
  xaiSpeechToText?: TestXaiSpeechToTextServiceOptions;
  twitterBot?: TestTwitterBotServiceOptions;
  stripe?: TestStripeServiceOptions;
  revenueCat?: TestRevenueCatServiceOptions;
  sharingInvites?: TestSharingInviteServiceOptions;
  pdfIngestionRunner?: TestPdfIngestionRunnerService;
  autoTaggingBackfillRunner?: TestAutoTaggingBackfillRunnerService;
  saveContentBulkImportRunner?: TestSaveContentBulkImportRunnerService;
  mediaTranscriptionRunner?: TestMediaTranscriptionRunnerService;
  namedEntityIndexingRunner?: TestNamedEntityIndexingRunnerService;
  books?: TestBooksServiceOptions;
};

export type TestBooksServiceOptions = {
  enrichBook?: (
    entity: Partial<BookContentEntity>,
  ) => Promise<BookMetadataPatch> | BookMetadataPatch;
};

export class TestBooksService implements BooksServiceInterface {
  constructor(private readonly options: TestBooksServiceOptions = {}) {}

  async fetchBookCover(
    _sourceUrl: string,
  ): Promise<Awaited<ReturnType<BooksServiceInterface["fetchBookCover"]>>> {
    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }

  async searchOpenLibrary(
    _params: Parameters<BooksServiceInterface["searchOpenLibrary"]>[0],
  ): Promise<Awaited<ReturnType<BooksServiceInterface["searchOpenLibrary"]>>> {
    return [];
  }

  async searchOpenLibraryAuthors(
    _params: Parameters<BooksServiceInterface["searchOpenLibraryAuthors"]>[0],
  ): Promise<
    Awaited<ReturnType<BooksServiceInterface["searchOpenLibraryAuthors"]>>
  > {
    return [];
  }

  async enrichBook(
    entity: Partial<BookContentEntity>,
  ): Promise<BookMetadataPatch> {
    return this.options.enrichBook?.(entity) ?? {};
  }
}

export type TestRevenueCatServiceOptions = {
  customerStateByUserId?: Record<string, RevenueCatCustomerState>;
  getCustomerState?: (appUserId: string) => Promise<RevenueCatCustomerState>;
};

export type TestScraperServiceOptions = {
  jsonByUrl?: Record<string, unknown>;
  fetchJSON?: <T>(urlToScrape: string) => Promise<T>;
};

export type TestAirtableServiceOptions = {
  usersByEmail?: Record<string, AirtableUser>;
  createOrUpdateUser?: (user: AirtableUser) => Promise<void>;
};

export type TestFeaturebaseServiceOptions = {
  upsertContact?: (contact: FeaturebaseContact) => Promise<void>;
};

export function createFallbackTestOpenRouterService(
  options: TestOpenRouterServiceOptions = {},
): OpenRouterServiceInterface {
  return new TestOpenRouterService(options);
}

export class TestSocialService implements SocialServiceInterface {
  async fetchRemoteImageAsset() {
    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }
}

export class TestLinkedInService
  extends LinkedInService
  implements LinkedInServiceInterface
{
  fetchPublicPostHtml(url: string) {
    return runBoundaryEffect(this.fetchPublicPostHtmlEffect(url));
  }

  async fetchPublicCompany(): Promise<never> {
    throw new Error("LinkedIn companies require the Memex Social API");
  }

  async fetchPublicPost(url: string) {
    return extractLinkedInPostSaveDataFromHtml({
      url,
      html: await this.fetchPublicPostHtml(url),
    });
  }
}

function buildDefaultRevenueCatCustomerState(
  userId: string,
): RevenueCatCustomerState {
  return {
    originalAppUserId: userId,
    hasActiveAppStoreEntitlement: false,
    hasActiveMobileEntitlement: false,
    activeMobileProductIds: [],
  };
}

export class TestScraperService implements ScraperServiceInterface {
  private jsonByUrl = new Map<string, unknown>();

  constructor(private options: TestScraperServiceOptions = {}) {
    for (const [url, value] of Object.entries(options.jsonByUrl ?? {})) {
      this.jsonByUrl.set(url, value);
    }
  }

  setJSON(params: { url: string; payload: unknown }) {
    this.jsonByUrl.set(params.url, params.payload);
  }

  async fetchJSON<T>(urlToScrape: string): Promise<T> {
    if (this.options.fetchJSON) {
      return this.options.fetchJSON<T>(urlToScrape);
    }

    if (!this.jsonByUrl.has(urlToScrape)) {
      throw new Error(`No test scraper payload configured for ${urlToScrape}`);
    }

    return this.jsonByUrl.get(urlToScrape) as T;
  }
}

export class TestAirtableService implements AirtableServiceInterface {
  private usersByEmail = new Map<string, AirtableUser>();

  constructor(private options: TestAirtableServiceOptions = {}) {
    for (const [email, user] of Object.entries(options.usersByEmail ?? {})) {
      this.usersByEmail.set(email, user);
    }
  }

  setUser(user: AirtableUser) {
    this.usersByEmail.set(user.email, user);
  }

  getUser(email: string): AirtableUser | undefined {
    return this.usersByEmail.get(email);
  }

  createOrUpdateUser(user: AirtableUser): Effect.Effect<void, unknown> {
    return attempt(async () => {
      if (this.options.createOrUpdateUser) {
        return this.options.createOrUpdateUser(user);
      }

      this.usersByEmail.set(user.email, user);
    });
  }
}

export class TestFeaturebaseService implements FeaturebaseServiceInterface {
  readonly contacts: FeaturebaseContact[] = [];

  constructor(private options: TestFeaturebaseServiceOptions = {}) {}

  upsertContact(contact: FeaturebaseContact): Effect.Effect<void, unknown> {
    return attempt(async () => {
      if (this.options.upsertContact) {
        return this.options.upsertContact(contact);
      }
      this.contacts.push(contact);
    });
  }
}

export class TestRevenueCatService implements RevenueCatServiceInterface {
  private customerStateByUserId = new Map<string, RevenueCatCustomerState>();

  constructor(private options: TestRevenueCatServiceOptions = {}) {
    for (const [userId, state] of Object.entries(
      options.customerStateByUserId ?? {},
    )) {
      this.customerStateByUserId.set(userId, state);
    }
  }

  setCustomerState(params: {
    userId: string;
    customerState: RevenueCatCustomerState;
  }) {
    this.customerStateByUserId.set(params.userId, params.customerState);
  }

  getCustomerState(
    appUserId: string,
  ): Effect.Effect<RevenueCatCustomerState, unknown> {
    return attempt(async () => {
      if (this.options.getCustomerState) {
        return this.options.getCustomerState(appUserId);
      }

      return (
        this.customerStateByUserId.get(appUserId) ??
        buildDefaultRevenueCatCustomerState(appUserId)
      );
    });
  }
}

export function createHighPriorityTestServices(
  overrides: TestBackendServiceOverrides = {},
) {
  return {
    youtubeTranscripts: new TestYoutubeTranscriptService(
      overrides.youtubeTranscripts,
    ),
    youtubeChannels: new TestYoutubeChannelService(overrides.youtubeChannels),
    twitter: new TestTwitterService(overrides.twitter),
    facebook: new TestFacebookService(overrides.facebook),
    instagram: new TestInstagramService(overrides.instagram),
    tiktok: new TestTiktokService(overrides.tiktok),
    reddit: new TestRedditService(overrides.reddit),
    mediaTranscription: new TestMediaTranscriptionService(
      overrides.mediaTranscription,
    ),
    xaiSpeechToText: new TestXaiSpeechToTextService(overrides.xaiSpeechToText),
    twitterBot: new TestTwitterBotService(overrides.twitterBot),
    stripe: new TestStripeService(overrides.stripe),
    revenueCat: new TestRevenueCatService(overrides.revenueCat),
  };
}

export function createRemainingTestServices(
  overrides: TestBackendServiceOverrides = {},
) {
  return {
    scrapers: new TestScraperService(overrides.scrapers),
    airtable: new TestAirtableService(overrides.airtable),
    featurebase: new TestFeaturebaseService(overrides.featurebase),
    assemblyAI: new TestAssemblyAIService(overrides.assemblyAI),
    sharingInvites: new TestSharingInviteService(overrides.sharingInvites),
    pdfIngestionRunner:
      overrides.pdfIngestionRunner ?? new TestPdfIngestionRunnerService(),
    autoTaggingBackfillRunner:
      overrides.autoTaggingBackfillRunner ??
      new TestAutoTaggingBackfillRunnerService(),
    saveContentBulkImportRunner:
      overrides.saveContentBulkImportRunner ??
      new TestSaveContentBulkImportRunnerService(),
    namedEntityIndexingRunner:
      overrides.namedEntityIndexingRunner ??
      new TestNamedEntityIndexingRunnerService(),
    mediaTranscriptionRunner:
      overrides.mediaTranscriptionRunner ??
      new TestMediaTranscriptionRunnerService(),
    books: new TestBooksService(overrides.books),
  };
}

export function createTestBackendServices(options?: {
  openRouter?: BackendServicesModules["openRouter"];
  overrides?: TestBackendServiceOverrides;
  db?: BackendDatabaseClient;
}): BackendServicesModules {
  const highPriorityServices = createHighPriorityTestServices(
    options?.overrides,
  );
  const remainingServices = createRemainingTestServices(options?.overrides);

  return {
    ...createBackendServices({
      db: options?.db,
      contentEnrichmentFetch: (input, init) => globalThis.fetch(input, init),
    }),
    social: new TestSocialService(),
    linkedIn: new TestLinkedInService({
      outbound: new SafeOutboundRequestService((input, init) =>
        globalThis.fetch(input, init),
      ),
    }),
    images: createImagesService({
      fetch: (input, init) => globalThis.fetch(input, init),
      outbound: new SafeOutboundRequestService((input, init) =>
        globalThis.fetch(input, init),
      ),
    }),
    youtube: new YoutubeService({
      fetch: (input, init) => globalThis.fetch(input, init),
    }),
    providerRuntime: new (class extends ProviderRuntimeService {
      async listConnectionsForUser() {
        return [];
      }
    })({}),
    runtimeConfig: createRuntimeConfig({
      environment: {
        useEmulator: true,
        mode: "test",
        publicOrigin: "http://localhost:54321",
      },
      localPublicImageFunctionBaseUrl: "http://localhost:54321",
    }),
    crypto: new CryptoService(globalThis.crypto),
    openRouter:
      options?.openRouter ??
      createFallbackTestOpenRouterService(options?.overrides?.openRouter),
    youtubeTranscripts: highPriorityServices.youtubeTranscripts,
    youtubeChannels: highPriorityServices.youtubeChannels,
    twitter: highPriorityServices.twitter,
    facebook: highPriorityServices.facebook,
    instagram: highPriorityServices.instagram,
    tiktok: highPriorityServices.tiktok,
    reddit: highPriorityServices.reddit,
    stripe: highPriorityServices.stripe,
    revenueCat: highPriorityServices.revenueCat,
    scrapers: remainingServices.scrapers,
    airtable: remainingServices.airtable,
    featurebase: remainingServices.featurebase,
    assemblyAI: remainingServices.assemblyAI,
    sharingInvites: remainingServices.sharingInvites,
    pdfIngestionRunner: remainingServices.pdfIngestionRunner,
    autoTaggingBackfillRunner: remainingServices.autoTaggingBackfillRunner,
    saveContentBulkImportRunner: remainingServices.saveContentBulkImportRunner,
    mediaTranscriptionRunner: remainingServices.mediaTranscriptionRunner,
    namedEntityIndexingRunner: remainingServices.namedEntityIndexingRunner,
    books: remainingServices.books,
    mediaTranscription: highPriorityServices.mediaTranscription,
    xaiSpeechToText: highPriorityServices.xaiSpeechToText,
    twitterBot: highPriorityServices.twitterBot,
  };
}
