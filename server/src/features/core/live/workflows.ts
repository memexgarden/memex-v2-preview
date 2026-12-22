import { createJevBoundary } from "./create-jev-evaluator";
import {
  getImageProxyLogic,
  createRailwayDeploymentWebhookWorkflow,
} from "./workflow-logic-caches";
import { buildAvailablePlans } from "~/features/entitlements/utils/billing-catalog";
import { EntitlementsBillingPortalLogic } from "~/features/entitlements/logic/entitlements-billing-portal-logic";
import { EntitlementsBillingSummaryLogic } from "~/features/entitlements/logic/entitlements-billing-summary-logic";
import { createCheckoutWorkflow } from "./checkout-workflow";
import { EntitlementsMobilePurchaseLogic } from "~/features/entitlements/logic/entitlements-mobile-purchase-logic";
import {
  getConfiguredMemexWebAppOrigin,
  getDefaultMemexWebAppOrigin,
} from "~/features/core/utils/web-app-origin";
import { ContentSummaryLogic } from "~/features/content-enrichment/logic/content-summary-logic";
import { UsersLogic } from "~/features/users/logic/users-logic";
import { ContentProcessingTriggerLogic } from "~/features/content-processing/logic/content-processing-trigger-logic";
import { AiBillingLogic } from "~/features/ai-billing/logic/ai-billing-logic";
import { AiProviderGatewayLogic } from "~/features/ai-billing/logic/ai-provider-gateway-logic";
import { AnnotationEnrichmentLogic } from "~/features/annotations/logic/annotation-enrichment-logic";
import { BlogLogic } from "~/features/blog/logic/blog-logic";
import { V1SubscriberGrantLogic } from "~/features/entitlements/logic/v1-subscriber-grant-logic";
import { getEnv, isEmulator } from "~/features/core/utils/env";
import { createAiBillingWorkflow } from "~/features/ai-billing/utils/billing-workflow";
import { OnboardingLogic } from "~/features/onboarding/logic/onboarding-logic";
import { ImageAnalysisLogic } from "~/features/images/logic/image-analysis-logic";
import { PrepareImageUploadLogic } from "~/features/images/logic/prepare-image-upload-logic";
import type { ImagesStorageInterface } from "~/features/images/storage/images-storage";
import { ProcessPdfEmbeddingsLogic } from "~/features/search/logic/process-pdf-embeddings-logic";
import { SearchContentApiLogic } from "~/features/search/logic/search-content-api-logic";
import { StreamSearchLogic } from "~/features/search/logic/stream-search-logic";
import { QdrantChunkIndexingLogicPlugin } from "~/features/search/logic/qdrant-chunk-indexing-logic-plugin";
import { createSharingAccessWorkflow } from "~/features/sharing/utils/access";
import { recordSummaryAiConnectionUnavailable } from "~/features/content-processing/utils/processing-requests";
import { createContentApiWorkflow } from "./create-content-api-workflow";
import { createMemexServicesWorkflow } from "./create-memex-services-workflow";
import { readContentEnrichmentTiming } from "../../content-enrichment/utils/read-content-enrichment-timing";
import {
  parseStripePriceIds,
  type StripePriceIds,
} from "~/features/entitlements/utils/billing-catalog";
import {
  enrichVideoMediaSummaries,
  hasMissingVideoMediaSummaries,
} from "~/features/content-enrichment/utils/enrich-video-media-summaries";
import { TiktokSaveLogic } from "~/features/tiktok/logic/tiktok-save-logic";
import { TiktokVideoFetchLogic } from "~/features/tiktok/logic/tiktok-video-fetch-logic";
import { TranscriptionsLogic } from "~/features/transcriptions/logic/transcriptions-logic";
import { VoiceInputLogic } from "~/features/voice-input/logic/voice-input-logic";
import { BooksLogic } from "~/features/books/logic/books-logic";
import { transcribeMediaUrlWithBilling } from "~/features/media-transcription/utils/transcribe-media-url-with-billing";
import { ViewReadAccessLogic } from "~/features/views/logic/view-read-access-logic";
import { memoizeSyncFactory } from "~/features/core/utils/lazy";
import { RedditMediaLogic } from "~/features/reddit/logic/reddit-media-logic";
import type { BackendLogicDeps } from "../handlers/types";

import { resolvePdfSourceStorageBucket } from "~/features/page-interactions/utils/resolve-pdf-source-storage-bucket";
import {
  createTwitterBotWorkflow,
  createTwitterLogic,
  createXSyncWorkflow,
  getLiveXSyncConfig,
  type XSyncConfig,
} from "./x-workflows";
import { createPageInteractionsWorkflow } from "./create-page-interactions-workflow";
import {
  createOnboardingOfferWorkflow,
  createRevenueCatWebhookWorkflow,
  createStripeWebhookWorkflow,
} from "./create-billing-workflows";
import {
  createContentBillingLogic,
  createContentBillingWorkflow,
} from "./create-content-billing-workflow";
import {
  createAgentCreateUserWorkflow,
  createUserInitializationWorkflow,
} from "./create-user-initialization-workflows";
import { createUsersWorkflow } from "./create-users-workflow";
import { createContentEnrichmentWorkflow } from "./create-content-enrichment-workflow";
import { createInstagramContentDataLogic } from "./create-instagram-content-data";
import {
  createYoutubeSaveEnrichmentWorkflow,
  createYoutubeTranscriptWorkflow,
} from "./create-youtube-workflows";
import { createSocialSaveWorkflow } from "./create-social-save-workflow";
import { createTiktokEnrichmentWorkflow } from "./create-tiktok-enrichment-workflow";
import { createTwitterWorkflow } from "./create-twitter-workflow";
import { createMcpRuntimeWorkflow } from "./create-mcp-runtime-workflow";
import { createSearchRuntimeWorkflow } from "./create-search-runtime-workflow";
import {
  createSearchIndexing,
  createSearchWorkflow,
} from "./create-search-workflow";
import { createSharingRuntimeWorkflow } from "./create-sharing-runtime-workflow";
import { createViewsWorkflow } from "./create-views-workflow";
import {
  getSearchRuntimeConfig,
  getSharedLibraryInvalidationListener,
  getSharedSearchL1Cache,
  getSharedSearchSessionStore,
} from "./search-process-state";
import {
  createImageAnalysisWorkflow,
  createUploadImageWorkflow,
} from "./create-image-workflows";
import { createKindleClippingsWorkflow } from "./create-kindle-clippings-workflow";
import { createLinkedInWorkflow } from "./create-linkedin-workflow";
import { createMediaEnrichmentWorkflow } from "./create-media-enrichment-workflow";
import { createSocialProfileAssetsWorkflow } from "./create-social-profile-assets-workflow";
import { createTranscriptionWorkflow } from "./create-transcription-workflow";
import {
  createAiChatWorkflow,
  createAiModelCatalogWorkflow,
} from "./create-ai-model-workflows";
import { createProviderRuntimeTaskExecutor } from "./create-provider-runtime-task-executor";
import { bindSearchWorkflow } from "./bind-search-workflow";
import type { BackendWorkflows } from "./types";

export { createXSyncWorkflow, type XSyncConfig } from "./x-workflows";

export { createConfiguredBackendStorage } from "./setup-storage";

const getPdfSourceStorageBucket = memoizeSyncFactory(
  resolvePdfSourceStorageBucket,
);

const getContentEnrichmentTiming = memoizeSyncFactory(
  readContentEnrichmentTiming,
);

export const getMediaTranscriptionTimingLogs = (): boolean =>
  getContentEnrichmentTiming().transcription;

export function createBackendWorkflows(
  deps: BackendLogicDeps & {
    imageUploadStorage?: ImagesStorageInterface;
    railwayWebhookSecret?: string;
    xSyncConfig?: XSyncConfig;
    pdfSourceStorageBucket?: string;
    selfHosted?: boolean;
    stripePriceIds?: StripePriceIds;
  },
): BackendWorkflows {
  const { storage, services } = deps;
  const selfHosted = deps.selfHosted ?? Boolean(getEnv("MEMEX_INSTANCE_ID"));
  const xSyncWorkflow = createXSyncWorkflow(
    deps.xSyncConfig ?? getLiveXSyncConfig(),
  );
  const searchL1Cache = getSharedSearchL1Cache();
  const config = getSearchRuntimeConfig();
  const searchSessionStore = getSharedSearchSessionStore();
  const evaluateJev = createJevBoundary(services);
  const imageAnalysis = new ImageAnalysisLogic({
    services,
    storage: storage.images,
  });
  const twitter = createTwitterLogic({ storage, services });
  const usersLogic = new UsersLogic({
    storage: { user: deps.storage.user },
  });
  const imageAnalysisWorkflow = createImageAnalysisWorkflow(imageAnalysis);
  const uploadStorage = deps.imageUploadStorage ?? storage.images;
  const prepareImageUpload = new PrepareImageUploadLogic({
    images: uploadStorage,
  });

  const contentBilling = createContentBillingLogic({
    storage,
    users: usersLogic,
    selfHosted,
  });
  const pdfSourceStorageBucket =
    deps.pdfSourceStorageBucket ?? getPdfSourceStorageBucket();
  const v1SubscriberGrant = new V1SubscriberGrantLogic({
    storage: { entitlements: deps.storage.entitlements },
    services: deps.services,
  });
  const stripePriceIds =
    deps.stripePriceIds ?? parseStripePriceIds(getEnv("STRIPE_PRICE_IDS"));
  const agentRuntimeToken = getEnv("AGENT_RUNTIME_INTERNAL_TOKEN");
  const executeProviderRuntimeTask =
    createProviderRuntimeTaskExecutor(services);
  const sharingAccessWorkflow = createSharingAccessWorkflow();
  const chunkIndexing = new QdrantChunkIndexingLogicPlugin({
    storage,
    services: {},
  });
  const searchIndexing = createSearchIndexing(chunkIndexing);

  const appDeps = { services, storage };
  const aiBillingWorkflow = createAiBillingWorkflow({
    expectedServiceToken: agentRuntimeToken.trim(),
  });
  const contentSummaryWorkflow = new ContentSummaryLogic({
    storage,
    services,
    aiBillingWorkflow,
    executeProviderRuntimeTask,
    recordSummaryAiConnectionUnavailable: (input) =>
      recordSummaryAiConnectionUnavailable({ deps: appDeps, ...input }),
    saveSummary: async ({ contentEntityId, summary }) => {
      await storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId,
        patch: { summary },
      });
    },
  });
  const instagramContentData = createInstagramContentDataLogic(services);

  const searchContentApi: SearchContentApiLogic["execute"] = (input, request) =>
    searchHandlers.searchWorkflow.searchContentApi(input, request);
  const transcriptionWorkflow = createTranscriptionWorkflow({
    storage,
    contentBilling,
    selfHosted,
  });
  const getLibraryInvalidationListener = () =>
    getSharedLibraryInvalidationListener({
      sentry: services.backendSentry,
      search: storage.search,
    });
  const viewReadAccess = new ViewReadAccessLogic({
    storage,
    getInvalidationListener: getLibraryInvalidationListener,
  });
  const isProductionApp =
    getEnv("APP_ENV") === "production" || getEnv("NODE_ENV") === "production";
  const catalog = {
    isProductionApp,
    stripePriceIds,
  };

  const webAppOrigin =
    getConfiguredMemexWebAppOrigin() || getDefaultMemexWebAppOrigin();

  const workflows: BackendWorkflows = {
    twitterBotWorkflow: createTwitterBotWorkflow({
      storage,
      services,
      getHandlerDeps: (context, userId) => ({
        ...deps,
        ...searchHandlers,
        ...context,
        userId,
      }),
      initializeBotUser: (input) =>
        workflows.userInitializationWorkflow.initializeUser(input),
      chunkIndexing,
      twitter,
    }),
    pdfEmbeddingsWorkflow: (input, request) =>
      searchHandlers.pdfEmbeddingsWorkflow(input, request),
    streamSearchWorkflow: (input, request) =>
      searchHandlers.streamSearchWorkflow(input, request),
    agentCreateUserWorkflow: createAgentCreateUserWorkflow({
      storage,
      services,
      getServerTimestamp: deps.getServerTimestamp,
      users: usersLogic,
      v1SubscriberGrant,
    }),
    availablePlansWorkflow: {
      getAvailablePlans: async () => buildAvailablePlans(catalog),
    },
    billingPortalWorkflow: new EntitlementsBillingPortalLogic({
      storage: deps.storage,
      services: deps.services,
      users: usersLogic,
      webAppOrigin,
    }),
    billingSummaryWorkflow: new EntitlementsBillingSummaryLogic({
      storage: deps.storage,
      services: deps.services,
      users: usersLogic,
      catalog,
      webAppOrigin,
    }),
    checkoutWorkflow: createCheckoutWorkflow({
      storage: deps.storage,
      services: deps.services,
      users: usersLogic,
      catalog,
      webAppOrigin,
    }),
    mobilePurchaseWorkflow: new EntitlementsMobilePurchaseLogic({
      storage: deps.storage,
      services: deps.services,
      users: usersLogic,
    }),
    onboardingOfferWorkflow: createOnboardingOfferWorkflow({ isProductionApp }),
    revenueCatWebhookWorkflow: createRevenueCatWebhookWorkflow({
      storage,
      users: usersLogic,
      isProductionApp,
    }),
    stripeWebhookWorkflow: createStripeWebhookWorkflow({
      storage,
      services,
      users: usersLogic,
      stripePriceIds,
    }),
    aiChatWorkflow: createAiChatWorkflow({ storage, services }),
    contentProcessingTriggerWorkflow: new ContentProcessingTriggerLogic({
      storage,
    }),
    contentSummaryWorkflow,
    modelBillingWorkflow: new AiBillingLogic(deps),
    aiBillingWorkflow,
    aiProviderGatewayWorkflow: new AiProviderGatewayLogic(deps),
    aiModelCatalogWorkflow: createAiModelCatalogWorkflow({ storage, services }),
    annotationEnrichmentWorkflow: new AnnotationEnrichmentLogic({
      storage: deps.storage,
      analyzeImage: (input) =>
        imageAnalysis.analyzeTransformedStorageImage(input),
    }),
    blogWebhookWorkflow: {
      logic: new BlogLogic(deps),
      key: getEnv("OUTRANK_WEBHOOK_KEY"),
    },
    aiRuntimeWorkflow: { executeProviderRuntimeTask },
    contentProcessingWorkflow: {
      recordSummaryAiConnectionUnavailable,
    },
    contentApiWorkflow: createContentApiWorkflow(
      deps,
      selfHosted,
      () => workflows,
    ),
    memexServicesWorkflow: createMemexServicesWorkflow({
      storage,
      contentBillingWorkflow: contentBilling,
      getContentApiWorkflow: () => workflows.contentApiWorkflow,
      selfHosted,
    }),
    contentBillingWorkflow: createContentBillingWorkflow(contentBilling),
    socialProfileAssetsWorkflow: createSocialProfileAssetsWorkflow(),
    mediaEnrichmentWorkflow: createMediaEnrichmentWorkflow(
      transcriptionWorkflow,
    ),
    bookEnrichmentWorkflow: {
      enrichBook: ({ entity, services }) =>
        new BooksLogic(services.books).enrichBook(entity),
    },
    xSyncWorkflow,
    createXOwnKeysSyncWorkflow: xSyncWorkflow.createLogic,
    railwayDeploymentWebhookWorkflow: createRailwayDeploymentWebhookWorkflow({
      backendSentry: services.backendSentry,
      secret: deps.railwayWebhookSecret ?? "",
    }),
    contentEnrichmentWorkflow: createContentEnrichmentWorkflow({
      storage,
      services,
      imageAnalysis,
      twitter,
      instagramContentData,
      contentSummaryWorkflow,
    }),
    imageAnalysisWorkflow,
    imageProxyWorkflow: getImageProxyLogic(services.images),
    prepareImageUploadWorkflow: prepareImageUpload,
    uploadImageWorkflow: createUploadImageWorkflow({
      images: uploadStorage,
      services,
    }),
    kindleClippingsWorkflow: createKindleClippingsWorkflow(services),
    linkedInWorkflow: createLinkedInWorkflow(),
    mcpRuntimeWorkflow: createMcpRuntimeWorkflow({
      storage,
      contentBilling,
      searchContentApi,
    }),
    contentEnrichmentTiming: getContentEnrichmentTiming(),
    mediaTranscriptionTimingLogs: getMediaTranscriptionTimingLogs(),
    onboardingWorkflow: new OnboardingLogic({
      storage: {},
      services: {},
      users: usersLogic,
    }),
    pageInteractionsRuntimeWorkflow: createPageInteractionsWorkflow({
      storage,
      services,
      selfHosted,
      contentBilling,
      sharingAccessWorkflow,
      searchIndexing,
      pdfSourceStorageBucket,
      evaluateJev,
    }),
    searchRuntimeWorkflow: createSearchRuntimeWorkflow({
      executeProviderRuntimeTask,
    }),
    redditMediaWorkflow: new RedditMediaLogic({
      storage: { reddit: storage.reddit },
      services: { reddit: services.reddit },
    }),
    searchWorkflow: createSearchWorkflow({
      services,
      evaluateJev,
      aiBillingWorkflow,
      executeProviderRuntimeTask,
      chunkIndexing,
      searchIndexing,
      cache: searchL1Cache,
      searchSessionStore,
      directQdrantUserScopeEnabled: config.directQdrantUserScopeEnabled,
      getLibraryInvalidationListener,
      searchContentApi,
      getBoundSearchWorkflow: () => searchHandlers.searchWorkflow,
    }),
    sharingRuntimeWorkflow: createSharingRuntimeWorkflow({ searchContentApi }),
    socialSaveWorkflow: createSocialSaveWorkflow({
      services,
      instagramContentData,
      twitter,
    }),
    twitterWorkflow: createTwitterWorkflow({ storage, services, twitter }),
    userInitializationWorkflow:
      createUserInitializationWorkflow(v1SubscriberGrant),
    usersWorkflow: createUsersWorkflow({
      storage,
      services,
      getServerTimestamp: deps.getServerTimestamp,
      chunkIndexing,
    }),
    videoSummaryWorkflow: {
      enrichVideoMediaSummaries,
      hasMissingVideoMediaSummaries,
    },
    youtubeSaveEnrichmentWorkflow: createYoutubeSaveEnrichmentWorkflow(),
    youtubeTranscriptWorkflow: createYoutubeTranscriptWorkflow(),
    sharingAccessWorkflow,
    tiktokEnrichmentWorkflow: createTiktokEnrichmentWorkflow({
      storage,
      services,
      contentSummaryWorkflow,
      imageAnalysisWorkflow,
      selfHosted,
      getWorkflows: () => workflows,
      getVideoFetch: () => tiktokVideoFetch,
    }),
    tiktokSaveWorkflow: new TiktokSaveLogic({
      tiktok: deps.services.tiktok,
    }),
    transcriptionWorkflow,
    transcriptionsWorkflow: new TranscriptionsLogic({
      storage: deps.storage,
      services: deps.services,
      getServerTimestamp: deps.getServerTimestamp,
      contentBillingWorkflow: {
        chargeUsageBalance:
          contentBilling.chargeUsageBalance.bind(contentBilling),
      },
    }),
    viewReadAccessWorkflow: viewReadAccess,
    viewsWorkflow: createViewsWorkflow({
      db: deps.db,
      storage,
      services,
      viewReadAccess,
      resolveViewExpressionContentEntityIds: (input) =>
        searchHandlers.searchWorkflow.resolveViewExpressionContentEntityIds(
          input,
        ),
    }),
    voiceInputWorkflow: new VoiceInputLogic({
      services: deps.services,
      executeProviderRuntimeTask,
    }),
  };

  const tiktokVideoFetch = new TiktokVideoFetchLogic({
    services,
    storage,
    imageAnalysisWorkflow,
    socialProfileAssetsWorkflow: workflows.socialProfileAssetsWorkflow,
    transcribeMediaUrl: (input) =>
      transcribeMediaUrlWithBilling({
        ...input,
        deps: {
          ...deps,
          ...workflows,
          // The function compiler only includes workflows it sees by name.
          mediaEnrichmentWorkflow: workflows.mediaEnrichmentWorkflow,
        },
      }),
    isEmulator: isEmulator(),
  });
  const searchHandlers = bindSearchHandlerWorkflows(deps, workflows);
  return searchHandlers;
}

export function bindSearchHandlerWorkflows(
  deps: BackendLogicDeps,
  workflows: BackendWorkflows,
): BackendWorkflows {
  const { storage, services } = deps;
  const searchWorkflow = bindSearchWorkflow({
    storage,
    services,
    searchWorkflow: workflows.searchWorkflow,
  });
  const searchDeps = { ...deps, ...workflows, searchWorkflow };
  const searchContent = new SearchContentApiLogic({
    ...searchDeps,
    logResponseTiming: getSearchRuntimeConfig().logResponseTiming,
  });
  const streamSearch = new StreamSearchLogic(searchDeps);
  const processPdfEmbeddings = new ProcessPdfEmbeddingsLogic({
    ...searchDeps,
    downloadAnalysisImage: (path) =>
      workflows.imageAnalysisWorkflow.downloadTransformedStorageImage({
        path,
        profile: "analysis",
      }),
  });
  const searchContentApi = searchContent.execute.bind(searchContent);
  return {
    ...workflows,
    pdfEmbeddingsWorkflow:
      processPdfEmbeddings.execute.bind(processPdfEmbeddings),
    streamSearchWorkflow: streamSearch.execute.bind(streamSearch),
    searchWorkflow: { ...searchWorkflow, searchContentApi },
    mcpRuntimeWorkflow: {
      ...workflows.mcpRuntimeWorkflow,
      searchContentApi,
    },
    sharingRuntimeWorkflow: {
      ...workflows.sharingRuntimeWorkflow,
      searchContentApi,
    },
  };
}

export { createNamedEntityIndexingWorkflow } from "./create-named-entity-indexing-workflow";
export {
  createTwitterMediaBackfillWorkflow,
  createV1SubscriberBackfillWorkflow,
} from "./create-backfill-workflows";
