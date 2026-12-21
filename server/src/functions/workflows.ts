import { createInviteRedirectBaseUrlReader } from './invite-redirect-base-url'
import { createJevBoundary } from './create-jev-evaluator'
import {
    getKindleClippingsLogic,
    getImageProxyLogic,
    createRailwayDeploymentWebhookWorkflow,
} from './workflow-logic-caches'
import { buildAvailablePlans } from '~/features/entitlements/billing-catalog'
import { EntitlementsBillingPortalLogic } from '~/features/entitlements/logic/entitlements-billing-portal-logic'
import { EntitlementsBillingSummaryLogic } from '~/features/entitlements/logic/entitlements-billing-summary-logic'
import { createCheckoutWorkflow } from './checkout-workflow'
import {
    getOnboardingOfferDiscountCode,
    ONBOARDING_OFFER_COUPON_IDS,
} from '~/features/entitlements/logic/entitlements-checkout-logic'
import { EntitlementsMobilePurchaseLogic } from '~/features/entitlements/logic/entitlements-mobile-purchase-logic'
import { EntitlementsRevenueCatWebhookLogic } from '~/features/entitlements/logic/entitlements-revenue-cat-webhook-logic'
import {
    getConfiguredMemexWebAppOrigin,
    getDefaultMemexWebAppOrigin,
} from '~/utils/web-app-origin'
import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { OpenRouterApiError } from '~/features/open-router/services'
import { ContentSummaryLogic } from '~/features/content-enrichment/logic/content-summary-logic'
import { ContentEntityPersistenceLogic } from '~/features/page-interactions/logic/content-entity-persistence-logic'
import { UsersLogic } from '~/features/users/logic/users-logic'
import { XCredentialStatusLogic } from '~/features/twitter/logic/x-credential-status-logic'
import { AiChatLogic } from '~/features/ai-billing/logic/ai-chat-logic'
import { ContentProcessingTriggerLogic } from '~/features/content-processing/logic/content-processing-trigger-logic'
import { AiBillingLogic } from '~/features/ai-billing/logic/model-billing'
import { AiProviderGatewayLogic } from '~/features/ai-billing/logic/ai-provider-gateway'
import { AIModelCatalogLogic } from '~/features/ai-model-catalog/logic/ai-model-catalog-logic'
import { ProviderRuntimeTaskLogic } from '~/features/ai-runtime/logic/provider-runtime-task-logic'
import { AiIqService } from '~/features/ai-model-catalog/services/ai-iq-service'
import { AnnotationEnrichmentLogic } from '~/features/annotations/logic/annotation-enrichment-logic'
import { BlogLogic } from '~/features/blog/logic/blog-logic'
import { EntitlementsStripeWebhookLogic } from '~/features/entitlements/logic/entitlements-stripe-webhook-logic'
import { ModelCreditTopUpsLogic } from '~/features/entitlements/logic/model-credit-top-ups-logic'
import { V1SubscriberGrantLogic } from '~/features/entitlements/logic/v1-subscriber-grant-logic'
import { readStripeModelCreditMetadata } from '~/features/entitlements/services/stripe-model-credit-metadata'
import { EntitlementsStorage } from '~/features/entitlements/storage'
import type { BackendDatabaseClient } from '~/types/database'
import { getEnv, isEmulator } from '~/utils/env'
import {
    IDLE_SLEEP_MINUTES_ENV,
    parseIdleSleepMinutes,
} from '@app/common/utils/runtime-idle-sleep'
import { createAiBillingWorkflow } from '~/features/ai-billing/logic/billing-workflow'
import { AgentActionDiscoveryLogic } from '~/features/agent-actions/logic/agent-action-discovery-logic'
import { runAgentAction } from './run-agent-action'
import { listAvailableTags } from '~/features/agent-actions/logic/tags'
import { McpClientSourcesLogic } from '~/features/mcp-server/logic/mcp-client-sources-logic'
import { OnboardingLogic } from '~/features/onboarding/logic/onboarding-logic'
import { initializeUser } from '~/features/auth/utils/create-new-user'
import { InstagramEnrichmentLogic } from '~/features/instagram/logic/instagram-enrichment-logic'
import {
    getFacebookPostData,
    mergeFacebookEntityForSave,
    resolveFacebookSourceUrl,
} from '~/features/facebook/functions/get-facebook-post-data'
import { ImageAnalysisLogic } from '~/features/images/logic/image-analysis-logic'
import { PrepareImageUploadLogic } from '~/features/images/logic/prepare-image-upload-logic'
import { UploadImageLogic } from '~/features/images/logic/upload-image-logic'
import type { ImagesStorageInterface } from '~/features/images/storage'
import { InstagramAssetsLogic } from '~/features/instagram/logic/instagram-assets-logic'
import { InstagramContentDataLogic } from '~/features/instagram/logic/instagram-content-data-logic'
import { LinkedInLogic } from '~/features/linkedIn/logic/linkedin-logic'
import {
    getLinkedInCompanySaveData,
    getLinkedInPostSaveData,
    getLinkedInProfileSaveData,
} from '~/features/linkedIn/functions/get-linkedin-post-data'
import { LinkedInPostEnrichmentLogic } from '~/features/linkedIn/logic/linkedin-post-enrichment-logic'
import { LinkedInProfileEnrichmentLogic } from '~/features/linkedIn/logic/linkedin-profile-enrichment-logic'
import {
    saveContentBatch,
    saveContentEntity,
    saveContentEntityFunction,
} from '~/features/page-interactions/logic/save-content-entity-logic'
import { DeleteContentEntityLogic } from '~/features/page-interactions/logic/delete-content-entity-logic'
import { FetchPdfProxyLogic } from '~/features/page-interactions/logic/fetch-pdf-proxy-logic'
import { GetContentEntitiesLogic } from '~/features/page-interactions/logic/get-content-entities-logic'
import { GetContentReferencesLogic } from '~/features/page-interactions/logic/get-content-references-logic'
import { GetPdfSearchSnippetsLogic } from '~/features/page-interactions/logic/get-pdf-search-snippets-logic'
import { materializeCanonicalChunks } from '~/features/search/indexing/shared/canonical-chunks'
import { buildCanonicalChunkReferenceEntity } from '~/features/search/indexing/shared/selector-chunks'
import {
    buildRequiredSocialIdentitySearchChunks,
    hasRequiredSocialIdentitySearchChunks,
} from '~/features/search/indexing/shared/social-identity-chunk-completeness'
import { ProcessPdfEmbeddingsLogic } from '~/features/search/logic/process-pdf-embeddings-logic'
import { SearchContentApiLogic } from '~/features/search/logic/search-content-api-logic'
import { StreamSearchLogic } from '~/features/search/logic/stream-search-logic'
import { indexContent } from '~/features/search/logic/index-content'
import { LibraryInvalidationListener } from '~/features/search/logic/library-invalidation-listener'
import { PostgresLibraryInvalidationService } from '~/features/search/services/postgres-library-invalidation-service'
import {
    resolveSearchFilterViewKeywords,
    resolveViewExpressionContentEntityIds,
} from '~/features/search/logic/qdrant-view-keywords'
import { SearchL1Cache } from '~/features/search/logic/search-l1-cache'
import { JevSearchQueryClassificationLogic } from '~/features/search/logic/jev-search-query-classification-logic'
import { JevNamedEntityAmbiguityLogic } from '~/features/search/logic/jev-named-entity-ambiguity-logic'
import { JevSearchRerankLogic } from '~/features/search/logic/jev-search-rerank-logic'
import { SearchRerankLogic } from '~/features/search/logic/search-rerank-logic'
import { SearchRetrievalLogic } from '~/features/search/logic/search-retrieval-logic'
import type { JevSearchDeps } from '~/features/search/logic/types'
import {
    normalizeInviteEmails,
    PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE,
} from '~/features/sharing/utils'
import { QdrantChunkIndexingLogicPlugin } from '~/features/search/logic/qdrant-chunk-indexing-logic-plugin'
import { SharingLogic } from '~/features/sharing/logic/sharing-logic'
import { createSharingAccessWorkflow } from '~/features/sharing/logic/access'
import { ensureSharedLibraryEntryLink } from '~/features/sharing/functions/ensure-shared-library-entry-link'
import { listSharedLibraryEntryLinks } from '~/features/sharing/functions/list-shared-library-entry-links'
import { updateSharedLibraryEntryLinkPermission } from '~/features/sharing/functions/update-shared-library-entry-link-permission'
import { TwitterBroadcastLogic } from '~/features/twitter/logic/twitter-broadcast-logic'
import { TwitterMediaBackfillLogic } from '~/features/twitter/logic/twitter-media-backfill-logic'
import { TwitterVideoTranscriptLogic } from '~/features/twitter/logic/twitter-video-transcript-logic'
import { XCredentialSetupLogic } from '~/features/twitter/logic/x-credential-setup-logic'
import type { TwitterWorkflow } from '~/features/twitter/types'
import { parseTweetPayload } from '~/features/twitter/utils/parse-tweet-payload'
import { resolveUserXApiAccess } from '~/features/twitter/utils/user-x-api-access'
import { syncSavedSocialPostTargets } from '~/features/twitter/logic/save-linked-tweet-articles'
import { enrichTweet } from '~/features/twitter/functions/enrich-tweet'
import { TwitterProfileEnrichmentLogic } from '~/features/twitter/logic/twitter-profile-enrichment-logic'
import { SocialLogic } from '~/features/social/logic/social-logic'
import { reportAsyncEnrichmentIssue } from '~/utils/async-enrichment-error-reporting'
import { createDeferredEnrichContentResult } from './utils/deferred-enrichment'
import { enrichRedditContent } from '~/features/reddit/functions/enrich-reddit-content'
import { enrichSubredditContent } from '~/features/reddit/functions/enrich-subreddit-content'
import { EnrichYoutubeContentLogic } from '~/features/youtube/logic/enrich-youtube-content-logic'
import { FetchYoutubeTranscriptLogic } from '~/features/youtube/logic/fetch-youtube-transcript-logic'
import { YoutubeTranscriptSummaryLogic } from '~/features/youtube/logic/youtube-transcript-summary-logic'
import { YoutubeChannelLogic } from '~/features/youtube/logic/youtube-channel-logic'
import {
    createContentProcessingRequest,
    createQueuedContentProcessingChild,
    failCurrentContentProcessingStage,
    findActiveContentProcessingRequestForContentEntity,
    loadContentProcessingRequest,
    markContentProcessingPipelineCompleted,
    markContentProcessingStageCompleted,
    markContentProcessingStageFailed,
    markContentProcessingStageFailedAndContinue,
    markContentProcessingStageRunning,
    markContentProcessingStageSkipped,
    patchContentProcessingResult,
    recordSummaryAiConnectionUnavailable,
    restartFailedContentProcessingRequestById,
    waitForContentProcessingStage,
} from '~/features/content-processing/logic/processing-requests'
import { getBaseSaveUsageListPriceMicros } from '~/features/entitlements/utils/content-billing'
import { createContentApiWorkflow } from './create-content-api-workflow'
import { createMemexServicesWorkflow } from './create-memex-services-workflow'
import { createYoutubeTranscriptDataLogic } from './create-youtube-transcript-data-logic'
import { readContentEnrichmentTiming } from './read-content-enrichment-timing'
import { JevEvaluationLogic } from '~/features/typesafe'
import { ContentProcessingPendingError } from '~/features/content-processing/types'
import {
    parseStripePriceIds,
    type StripePriceIds,
} from '~/features/entitlements/billing-catalog'
import { AgentCreateUserLogic } from '~/features/entitlements/logic/agent-create-user-logic'
import { getMemexWebAppOrigin } from '~/utils/web-app-origin'
import { ContentBillingLogic } from '~/features/entitlements/logic/content-billing-logic'
import {
    enrichVideoMediaSummaries,
    hasMissingVideoMediaSummaries,
} from '~/features/content-enrichment/utils/enrich-video-media-summaries'
import { GetPdfViewerSourceLogic } from '~/features/page-interactions/logic/get-pdf-viewer-source-logic'
import { PatchContentEntityMetadataLogic } from '~/features/page-interactions/logic/patch-content-entity-metadata-logic'
import { PreparePdfSourceUploadLogic } from '~/features/page-interactions/logic/prepare-pdf-source-upload-logic'
import { SaveContentByUrlLogic } from '~/features/page-interactions/logic/save-content-by-url-logic'
import { SaveUserLibraryEntryLogic } from '~/features/page-interactions/logic/save-user-library-entry-logic'
import { SetAnnotationPrivateLogic } from '~/features/page-interactions/logic/set-annotation-private-logic'
import type { ContentEnrichmentTiming } from '~/features/content-enrichment/types'
import { TiktokLogic } from '~/features/tiktok/logic/tiktok-logic'
import { TiktokSaveLogic } from '~/features/tiktok/logic/tiktok-save-logic'
import { TiktokVideoFetchLogic } from '~/features/tiktok/logic/tiktok-video-fetch-logic'
import { TranscriptionLogic } from '~/features/transcription/logic/transcription-logic'
import { TranscriptionsLogic } from '~/features/transcriptions/logic/transcriptions-logic'
import { VoiceInputLogic } from '~/features/voice-input/logic/voice-input-logic'
import { SearchSessionStore } from '~/features/search/logic/search-session-store'
import {
    hasUsageBalanceToStartStep,
    PROCESSING_INSUFFICIENT_CREDITS_MESSAGE,
    resolveBillingUserIdForEntity,
} from '~/features/entitlements/utils/content-billing'
import {
    buildUnavatarUrl,
    getSocialAvatarAssetPath,
    hasStoredImageAssetPath,
    uploadRemoteProfileImageAssetFromSources,
} from '~/features/social/utils/profile-assets'
import {
    RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
    RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
    uploadRemoteImageWithRailwayFallback,
} from '~/features/content-enrichment/utils/remote-image-storage'
import { isFeatureEnabledForUser } from '~/features/feature-flags/logic'
import { transcribeMediaUrlCandidatesWithBilling } from '~/features/content-enrichment/utils/transcribe-media-url-candidates-with-billing'
import { BooksLogic } from '~/features/books/logic'
import { transcribeMediaUrlWithBilling } from '~/features/media-transcription/utils/transcribe-media-url-with-billing'
import { resolveLandingDemoOwnerUserId } from '~/features/demo-mode/landing-demo'
import { resolveMediaRangeTextFromYoutubeEntity } from '~/features/page-interactions/utils/media-range-selector-text'
import { normalizeWebContentEntitiesForResponse } from '~/features/page-interactions/utils/normalize-web-content-entity'
import { recordUserQueryEvent } from '~/features/query-tracking/record-user-query-event'
import { resolveApiRouting } from '~/features/self-hosting/api-routing'
import {
    clearViewReadAccessCache,
    invalidateViewReadAccessCache,
    ViewReadAccessLogic,
} from '~/features/views/logic/view-read-access-logic'
import { ViewsLogic } from '~/features/views/logic'
import { PageInteractionsStorage } from '~/features/page-interactions/storage'
import { composePageInteractionsStorage } from '@app/common/features/page-interactions/logic'
import { MemexV1WebHtmlFallbackLogic } from '~/features/page-interactions/logic/memex-v1-web-html-fallback-logic'
import { PdfSaveLogic } from '~/features/page-interactions/logic/pdf-save-logic'
import { ReferencedContentSaveLogic } from '~/features/page-interactions/logic/referenced-content-save-logic'
import { SaveEnrichmentLogic } from '~/features/page-interactions/logic/save-enrichment-logic'
import { invokeEnrichContentFunction } from '~/features/page-interactions/utils/invoke-enrich-content-function'
import {
    SaveContentBatchLogic,
    type SaveBatchProcessingOperations,
} from '~/features/page-interactions/logic/save-content-batch-logic'
import { AnnotationSaveLogic } from '~/features/page-interactions/logic/annotation-save-logic'
import { UrlSaveLogic } from '~/features/page-interactions/logic/url-save-logic'
import { SavedContentMediaLogic } from '~/features/page-interactions/logic/saved-content-media-logic'
import { SaveTagsLogic } from '~/features/page-interactions/logic/save-tags-logic'
import { MEMEX_V1_FIREBASE_PROJECT_ID } from '~/features/memex-v1-migration/types'
import { memoizeSyncFactory } from '~/services/lazy'
import { RedditMediaLogic } from '~/features/reddit/logic/reddit-media-logic'
import { RumbleSaveLogic } from '~/features/rumble/logic/rumble-save-logic'
import { SaveContentPreparationLogic } from '~/features/page-interactions/logic/save-content-preparation-logic'
import { SaveContentSharingLogic } from '~/features/page-interactions/logic/save-content-sharing-logic'
import { AsyncFailureInboxLogic } from '~/features/page-interactions/logic/async-failure-inbox-logic'
import { BuildSavePayloadFromUrlInputLogic } from '~/features/page-interactions/logic/build-save-payload-from-url-input-logic'
import { MediaTranscriptionQueueLogic } from '~/features/page-interactions/logic/media-transcription-queue-logic'
import { SaveContentEnrichmentLogic } from '~/features/page-interactions/logic/save-content-enrichment-logic'
import { needsRequiredMediaEnrichment } from '@app/common/features/page-interactions/utils/required-media-ready'
import { PageContentRetrievalLogic } from '~/features/page-interactions/logic/page-content-retrieval-logic'
import { fetchPublicUrlContent } from '~/features/page-interactions/utils/fetch-public-url-content'
import { DeleteUserAccountLogic } from '~/features/users/logic/delete-user-account-logic'
import { GetUserProfilesByIdsLogic } from '~/features/users/logic/get-user-profiles-by-ids-logic'
import { UnlinkXProfileLogic } from '~/features/users/logic/unlink-x-profile-logic'
import { UpdateUserProfileLogic } from '~/features/users/logic/update-user-profile-logic'
import { UploadUserAvatarLogic } from '~/features/users/logic/upload-user-avatar-logic'
import { UploadUserBannerLogic } from '~/features/users/logic/upload-user-banner-logic'
import { XProfileSetupLogic } from '~/features/users/logic/x-profile-setup-logic'
import type {
    BackendLogicDeps,
    FunctionHandlerDeps,
    FunctionRequestContext,
} from './types'

import { resolvePdfSourceStorageBucket } from '~/features/page-interactions/utils/resolve-pdf-source-storage-bucket'
import {
    createTwitterBotWorkflow,
    createTwitterLogic,
    createXSyncWorkflow,
    getLiveXSyncConfig,
    type XSyncConfig,
} from './x-workflows'

export { createXSyncWorkflow, type XSyncConfig } from './x-workflows'

export { createConfiguredBackendStorage } from './utils/setup-storage'

const getPdfSourceStorageBucket = memoizeSyncFactory(
    resolvePdfSourceStorageBucket,
)

const getContentEnrichmentTiming = memoizeSyncFactory(
    readContentEnrichmentTiming,
)

export const getMediaTranscriptionTimingLogs = (): boolean =>
    getContentEnrichmentTiming().transcription
const getMcpAppOrigin = memoizeSyncFactory(getMemexWebAppOrigin)

const libraryInvalidationSlot = Symbol.for('memex.libraryInvalidationListener')
const processGlobal = globalThis as typeof globalThis & {
    [libraryInvalidationSlot]?: LibraryInvalidationListener
}

function createLibraryInvalidationListener({
    sentry,
    search,
}: {
    sentry: FunctionHandlerDeps['services']['backendSentry']
    search: FunctionHandlerDeps['storage']['search']
}): LibraryInvalidationListener {
    const url = getEnv('MEMEX_DIRECT_DATABASE_URL')
    return new LibraryInvalidationListener({
        sentry,
        search,
        idleSleepEnabled:
            parseIdleSleepMinutes(getEnv(IDLE_SLEEP_MINUTES_ENV)) != null,
        service: url ? new PostgresLibraryInvalidationService(url) : null,
    })
}

export type BackendWorkflows = Pick<
    FunctionHandlerDeps,
    | 'aiRuntimeWorkflow'
    | 'agentCreateUserWorkflow'
    | 'availablePlansWorkflow'
    | 'billingPortalWorkflow'
    | 'billingSummaryWorkflow'
    | 'checkoutWorkflow'
    | 'mobilePurchaseWorkflow'
    | 'onboardingOfferWorkflow'
    | 'revenueCatWebhookWorkflow'
    | 'stripeWebhookWorkflow'
    | 'aiBillingWorkflow'
    | 'contentProcessingWorkflow'
    | 'contentBillingWorkflow'
    | 'contentApiWorkflow'
    | 'memexServicesWorkflow'
    | 'socialProfileAssetsWorkflow'
    | 'mediaEnrichmentWorkflow'
    | 'bookEnrichmentWorkflow'
    | 'twitterWorkflow'
    | 'createXOwnKeysSyncWorkflow'
    | 'aiChatWorkflow'
    | 'contentProcessingTriggerWorkflow'
    | 'contentSummaryWorkflow'
    | 'modelBillingWorkflow'
    | 'aiProviderGatewayWorkflow'
    | 'aiModelCatalogWorkflow'
    | 'annotationEnrichmentWorkflow'
    | 'blogWebhookWorkflow'
    | 'contentEnrichmentTiming'
    | 'contentEnrichmentWorkflow'
    | 'imageAnalysisWorkflow'
    | 'imageProxyWorkflow'
    | 'prepareImageUploadWorkflow'
    | 'uploadImageWorkflow'
    | 'kindleClippingsWorkflow'
    | 'linkedInWorkflow'
    | 'mcpRuntimeWorkflow'
    | 'mediaTranscriptionTimingLogs'
    | 'onboardingWorkflow'
    | 'pageInteractionsRuntimeWorkflow'
    | 'searchRuntimeWorkflow'
    | 'railwayDeploymentWebhookWorkflow'
    | 'redditMediaWorkflow'
    | 'pdfEmbeddingsWorkflow'
    | 'streamSearchWorkflow'
    | 'searchWorkflow'
    | 'sharingRuntimeWorkflow'
    | 'socialSaveWorkflow'
    | 'userInitializationWorkflow'
    | 'usersWorkflow'
    | 'videoSummaryWorkflow'
    | 'twitterWorkflow'
    | 'youtubeSaveEnrichmentWorkflow'
    | 'youtubeTranscriptWorkflow'
    | 'sharingAccessWorkflow'
    | 'twitterBotWorkflow'
    | 'tiktokEnrichmentWorkflow'
    | 'tiktokSaveWorkflow'
    | 'transcriptionWorkflow'
    | 'transcriptionsWorkflow'
    | 'viewReadAccessWorkflow'
    | 'viewsWorkflow'
    | 'voiceInputWorkflow'
    | 'xSyncWorkflow'
>

// Bundles in the same process share one cache and one invalidation subscriber.
const searchSessionStoreSlot = Symbol.for('memex.searchSessionStore')
const shared = globalThis as typeof globalThis & {
    [searchSessionStoreSlot]?: SearchSessionStore
}

function readSearchSessionMaxBytes(): number {
    const mb = Number(getEnv('SEARCH_SESSION_CACHE_MAX_MB') || 512)
    const bytes = mb * 1024 * 1024
    if (!Number.isFinite(bytes) || mb <= 0)
        throw new Error('SEARCH_SESSION_CACHE_MAX_MB must be a positive number')
    return bytes
}

function resolveEnvValue(key: string): string | null {
    const denoEnvGetter = (
        globalThis as {
            Deno?: { env?: { get?: (name: string) => string | undefined } }
        }
    ).Deno?.env?.get
    const denoValue = denoEnvGetter?.(key)?.trim()
    if (denoValue) {
        return denoValue
    }

    const nodeValue = (
        globalThis as {
            process?: {
                env?: Record<string, string | undefined>
            }
        }
    ).process?.env?.[key]?.trim()
    if (nodeValue) {
        return nodeValue
    }

    return null
}

export async function createV1SubscriberBackfillWorkflow(options: {
    db: BackendDatabaseClient
    stripeSecretKey: string
}) {
    const logger = new ConsoleLoggerService({ minLevel: 'info' })
    const { createStripeService } = await import('../services/index.js')
    const stripe = await createStripeService({
        secretKey: options.stripeSecretKey,
        logger,
    })
    const grant = new V1SubscriberGrantLogic({
        storage: {
            entitlements: new EntitlementsStorage({ db: options.db, logger }),
        },
        services: { stripe },
    })
    return {
        listCustomerEmails: () => stripe.listCustomerEmails(),
        grantV1Subscriber: grant.grantIfEligible.bind(grant),
    }
}

function readPdfSourceStorageBucket(): string {
    const denoEnvGetter = (
        globalThis as {
            Deno?: { env?: { get?: (key: string) => string | undefined } }
        }
    ).Deno?.env?.get
    const denoValue = denoEnvGetter?.('PDF_SOURCE_STORAGE_BUCKET')?.trim()
    if (denoValue) {
        return denoValue
    }

    const nodeValue = (
        globalThis as {
            process?: {
                env?: Record<string, string | undefined>
            }
        }
    ).process?.env?.PDF_SOURCE_STORAGE_BUCKET?.trim()
    if (nodeValue) {
        return nodeValue
    }

    return 'pdf-assets'
}

function positiveIntegerSetting(name: string, defaultValue: number): number {
    const value = getEnv(name)
    if (!value) return defaultValue
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new Error(`${name} must be a positive integer`)
    }
    return parsed
}

const searchCacheSlot = Symbol.for('memex.searchL1Cache')
const sharedSearchCache = globalThis as typeof globalThis & {
    [searchCacheSlot]?: SearchL1Cache
}

const getSearchRuntimeConfig = memoizeSyncFactory(() => ({
    directQdrantUserScopeEnabled:
        getEnv('QDRANT_DIRECT_USER_SCOPE_ENABLED').trim() === 'true',
    logResponseTiming:
        getEnv('NODE_ENV') !== 'test' ||
        getEnv('SEARCH_TIMING_LOGS') === 'true',
}))

function createYoutubeChannelLogic(
    deps: Pick<FunctionHandlerDeps, 'services' | 'storage'>,
): YoutubeChannelLogic {
    return new YoutubeChannelLogic({
        services: deps.services,
        storage: deps.storage,
        hasStoredImageAssetPath,
        uploadRemoteProfileImageAssetFromSources,
    })
}

function splitFunctionDeps({
    getApiUrl,
    getPublishableKey,
    request,
    userId,
    authClaims,
    isServiceRequest,
    fixtureBundleId,
    invokeFunction,
    invokeRegisteredFunction,
    backgroundTaskTracker,
    ...appDeps
}: FunctionHandlerDeps): {
    appDeps: Omit<FunctionHandlerDeps, keyof FunctionRequestContext>
    requestContext: FunctionRequestContext
} {
    return {
        appDeps,
        requestContext: {
            getApiUrl,
            getPublishableKey,
            request,
            userId,
            authClaims,
            isServiceRequest,
            fixtureBundleId,
            invokeFunction,
            invokeRegisteredFunction,
            backgroundTaskTracker,
        },
    }
}

export function createBackendWorkflows(
    deps: BackendLogicDeps & {
        imageUploadStorage?: ImagesStorageInterface
        railwayWebhookSecret?: string
        xSyncConfig?: XSyncConfig
        pdfSourceStorageBucket?: string
        selfHosted?: boolean
        stripePriceIds?: StripePriceIds
    },
): BackendWorkflows {
    const { storage, services } = deps
    const selfHosted = deps.selfHosted ?? Boolean(getEnv('MEMEX_INSTANCE_ID'))
    const xSyncWorkflow = createXSyncWorkflow(
        deps.xSyncConfig ?? getLiveXSyncConfig(),
    )
    const searchL1Cache = (sharedSearchCache[searchCacheSlot] ??=
        new SearchL1Cache({
            ttl: positiveIntegerSetting(
                'MEMEX_SEARCH_L1_TTL_MS',
                24 * 60 * 60 * 1000,
            ),
            embeddingMaxEntries: positiveIntegerSetting(
                'MEMEX_SEARCH_L1_EMBEDDING_MAX_ENTRIES',
                5000,
            ),
            rewriteMaxEntries: positiveIntegerSetting(
                'MEMEX_SEARCH_L1_REWRITE_MAX_ENTRIES',
                5000,
            ),
        }))
    const config = getSearchRuntimeConfig()
    const searchSessionStore = (shared[searchSessionStoreSlot] ??=
        new SearchSessionStore(readSearchSessionMaxBytes()))
    const functionRegion = getEnv('MEMEX_REGION').trim() || null
    const evaluateJev = createJevBoundary(services)
    const rumbleSave = new RumbleSaveLogic({
        storage: {},
        services: { rumble: services.rumble },
    })
    const mcpClientSources = new McpClientSourcesLogic({
        storage: { mcpServer: storage.mcpServer },
        services: {},
    })
    const imageAnalysis = new ImageAnalysisLogic({
        services,
        storage: storage.images,
    })
    const twitter = createTwitterLogic({ storage, services })
    const twitterBroadcast = new TwitterBroadcastLogic({
        storage: {},
        services: { twitter: services.twitter },
    })
    const twitterVideoTranscript = new TwitterVideoTranscriptLogic({
        storage: { twitter: storage.twitter },
        services: {
            backendSentry: services.backendSentry,
            logger: services.logger,
        },
        hydrateBodies: storage.contentBodies.hydrateBodies.bind(
            storage.contentBodies,
        ),
    })
    const social = new SocialLogic(services.social, storage.social)
    const contentEntityPersistence = new ContentEntityPersistenceLogic({
        storage: { pageInteractions: storage.pageInteractions },
    })
    const usersLogic = new UsersLogic({
        storage: { user: deps.storage.user },
    })
    const twitterProfileEnrichment = new TwitterProfileEnrichmentLogic({
        storage: {
            twitter: storage.twitter,
        },
        services: {
            openRouter: services.openRouter,
            backendSentry: services.backendSentry,
            logger: services.logger,
        },
        pageInteractions: contentEntityPersistence,
        analyzeRemoteImageForIndexing: (sourceUrl) =>
            imageAnalysis.analyzeRemoteImageForIndexing({ sourceUrl }),
        hasStoredImageAssetPath: social.hasStoredImageAssetPath.bind(social),
        buildUnavatarUrl: (handle) =>
            buildUnavatarUrl({ network: 'twitter', handle }),
        uploadRemoteAvatar:
            social.uploadRemoteProfileImageAssetFromSources.bind(social),
        uploadTwitterProfileImageAsset:
            twitter.uploadTwitterProfileImageAsset.bind(twitter),
        reportAsyncEnrichmentIssue,
        createDeferredEnrichContentResult,
    })
    const credentialSetup = new XCredentialSetupLogic({
        storage: { twitterCredentials: storage.twitterCredentials },
        services: {},
        credentialSetup: services.xCredentialSetup,
    })
    const manageXDeveloperCredentials: TwitterWorkflow['manageXDeveloperCredentials'] =
        (input, deps) => {
            const requestTwitter = createTwitterLogic(deps)
            if (input.action === 'get' || !deps.userId) {
                return requestTwitter.getXDeveloperCredentials(deps.userId)
            }
            return requestTwitter.changeXDeveloperCredentials({
                input,
                userId: deps.userId,
                listener: deps.createXOwnKeysSyncWorkflow(deps),
            })
        }
    const imageAnalysisWorkflow = {
        analyzeImage: imageAnalysis.analyzeImage.bind(imageAnalysis),
        analyzeRemoteImageForIndexing:
            imageAnalysis.analyzeRemoteImageForIndexing.bind(imageAnalysis),
        analyzeTransformedStorageImage:
            imageAnalysis.analyzeTransformedStorageImage.bind(imageAnalysis),
        downloadTransformedStorageImage:
            imageAnalysis.downloadTransformedStorageImage.bind(imageAnalysis),
    }
    const uploadStorage = deps.imageUploadStorage ?? storage.images
    const prepareImageUpload = new PrepareImageUploadLogic({
        images: uploadStorage,
    })
    const uploadImage = new UploadImageLogic({
        images: uploadStorage,
        services,
    })
    const pdfSave = new PdfSaveLogic({
        storage,
        sourceStorageBucket: readPdfSourceStorageBucket(),
    })
    const referencedContentSave = new ReferencedContentSaveLogic({ storage })
    const saveEnrichment = new SaveEnrichmentLogic({
        storage,
        services,
        getWaitUntil: () => services.edgeRuntime.getWaitUntil(),
    })
    const indexSavedContent = (deps: FunctionHandlerDeps) => ({
        userId: deps.userId,
        backgroundTaskTracker: deps.backgroundTaskTracker,
        indexContent: (
            payload: Parameters<
                FunctionHandlerDeps['pageInteractionsRuntimeWorkflow']['indexContent']
            >[0],
        ) =>
            deps.pageInteractionsRuntimeWorkflow.indexContent(payload, {
                ...deps,
                isServiceRequest: true,
            }),
    })
    const saveBatch = new SaveContentBatchLogic({ storage, services })
    const processingOperations = (
        deps: FunctionHandlerDeps,
    ): SaveBatchProcessingOperations => ({
        createRequest: (params) =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.createContentProcessingRequest(
                { ...params, deps },
            ),
        createQueuedChild: (params) =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.createQueuedContentProcessingChild(
                { ...params, deps },
            ),
        completePipeline: (params) =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.markContentProcessingPipelineCompleted(
                { ...params, deps },
            ),
        patchResult: (params) =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.patchContentProcessingResult(
                { ...params, deps },
            ),
        failStage: (params) =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.failCurrentContentProcessingStage(
                { ...params, deps },
            ),
    })
    const annotationSave = new AnnotationSaveLogic({ storage })
    const urlSave = new UrlSaveLogic({
        storage,
        services,
        hydrateBodies: (target, options) =>
            storage.contentBodies.hydrateBodies(target, options),
    })
    const savedContentMedia = new SavedContentMediaLogic({
        storage,
        hydrateBodies: (target, options) =>
            storage.contentBodies.hydrateBodies(target, options),
        selfHosted,
    })
    const saveTags = new SaveTagsLogic({ storage })
    const fallback = new MemexV1WebHtmlFallbackLogic({
        loadRequest: (id) => storage.contentProcessing.loadRequest(id),
        loadMigrationSourceUserId: (params) =>
            storage.contentProcessing.loadMigrationSourceUserId(params),
        services,
        projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
    })

    const contentBilling = new ContentBillingLogic({
        storage: {},
        services: {},
        users: usersLogic,
        xCredentials: new XCredentialStatusLogic({
            storage: { twitterCredentials: storage.twitterCredentials },
        }),
        selfHosted,
    })
    const pdfViewerSource = new GetPdfViewerSourceLogic({
        storage,
        sourceStorageBucket:
            deps.pdfSourceStorageBucket ?? getPdfSourceStorageBucket(),
    })
    const patchContentEntityMetadata = new PatchContentEntityMetadataLogic({
        storage,
    })
    const preparePdfSourceUpload = new PreparePdfSourceUploadLogic({ storage })
    const saveContentByUrlLogic = new SaveContentByUrlLogic()
    const saveUserLibraryEntry = new SaveUserLibraryEntryLogic({
        storage,
        resolveLibrarySaveChargeMicros:
            contentBilling.resolveLibrarySaveChargeMicros.bind(contentBilling),
    })
    const setAnnotationPrivate = new SetAnnotationPrivateLogic({ storage })
    const v1SubscriberGrant = new V1SubscriberGrantLogic({
        storage: { entitlements: deps.storage.entitlements },
        services: deps.services,
    })
    const modelCreditTopUps = new ModelCreditTopUpsLogic({
        storage: { entitlements: deps.storage.entitlements },
        services: deps.services,
    })
    const stripePriceIds =
        deps.stripePriceIds ?? parseStripePriceIds(getEnv('STRIPE_PRICE_IDS'))
    const stripeWebhook = new EntitlementsStripeWebhookLogic({
        storage: {
            entitlements: deps.storage.entitlements,
        },
        services: deps.services,
        users: usersLogic,
        stripePriceIds,
        handleModelCreditStripeEvent: ({ eventId, eventType, resource }) => {
            const { metadata, ...payment } = resource
            return modelCreditTopUps.handleModelCreditStripeEvent({
                eventId,
                eventType,
                resource: payment,
                metadata: readStripeModelCreditMetadata({
                    eventType,
                    metadata,
                }),
            })
        },
    })
    const agentActionDiscoveryLogic = new AgentActionDiscoveryLogic()
    const agentRuntimeToken = getEnv('AGENT_RUNTIME_INTERNAL_TOKEN')
    const aiRuntimeLogic = new ProviderRuntimeTaskLogic({
        services: deps.services,
    })
    const executeProviderRuntimeTask =
        aiRuntimeLogic.executeProviderRuntimeTask.bind(aiRuntimeLogic)
    const sharingAccessWorkflow = createSharingAccessWorkflow()
    const chunkIndexing = new QdrantChunkIndexingLogicPlugin({
        storage,
        services: {},
    })
    const deleteSearchContentPoints: FunctionHandlerDeps['searchWorkflow']['deleteSearchContentPoints'] =
        ({ contentId }) =>
            chunkIndexing.deleteSearchContentPoints({ contentId })
    const syncSearchContentUserIds: FunctionHandlerDeps['searchWorkflow']['syncSearchContentUserIds'] =
        ({ contentId }) => chunkIndexing.syncSearchContentUserIds({ contentId })
    const deleteContentEntityLogic = new DeleteContentEntityLogic({
        storage: deps.storage,
        pageInteractionsRuntimeWorkflow: {
            deleteSearchContentPoints,
            syncSearchContentUserIds,
        },
    })
    const fetchPdfProxyLogic = new FetchPdfProxyLogic({
        service: deps.services.pageInteractions,
    })
    const getContentEntitiesLogic = new GetContentEntitiesLogic({
        storage: deps.storage,
        services: deps.services,
        sharingAccessWorkflow,
    })
    const getContentReferencesLogic = new GetContentReferencesLogic({
        storage: deps.storage,
        services: deps.services,
        sharingAccessWorkflow,
    })
    const getPdfSearchSnippetsLogic = new GetPdfSearchSnippetsLogic({
        storage: deps.storage,
    })

    const appDeps = { services, storage }
    const jevSearchDeps: JevSearchDeps = {
        storage: {},
        services,
        evaluateJev,
    }
    const jevClassifier = new JevSearchQueryClassificationLogic(jevSearchDeps)
    const jevAmbiguity = new JevNamedEntityAmbiguityLogic(jevSearchDeps)
    const jevRerank = new JevSearchRerankLogic(jevSearchDeps)
    const aiBillingWorkflow = createAiBillingWorkflow({
        expectedServiceToken: agentRuntimeToken.trim(),
    })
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
            })
        },
    })
    const searchRerank = new SearchRerankLogic({
        storage: {},
        services,
        aiBillingWorkflow,
        executeProviderRuntimeTask,
    })
    const getInstagramAvatarAssetPath = (handle: string) =>
        getSocialAvatarAssetPath({ network: 'instagram', handle })
    const instagramService = services.instagram
    const instagramContentData = new InstagramContentDataLogic({
        services: { instagram: instagramService },
        getAvatarAssetPath: getInstagramAvatarAssetPath,
    })
    const hasStoredImage = (assetPath: string) =>
        hasStoredImageAssetPath({ deps: appDeps, assetPath })
    const instagramAssets = new InstagramAssetsLogic({
        services: {
            instagram: instagramService,
            backendSentry: services.backendSentry,
        },
        storage: { instagram: storage.instagram },
        hasStoredImageAssetPath: hasStoredImage,
    })
    const instagramEnrichment = new InstagramEnrichmentLogic({
        ...appDeps,
        getAvatarAssetPath: getInstagramAvatarAssetPath,
        getInstagramPostData: (params) =>
            instagramContentData.getInstagramPostData(params),
        getInstagramProfileData: (params) =>
            instagramContentData.getInstagramProfileData(params),
        persistInstagramImages: (params) =>
            instagramAssets.persistInstagramImages(params),
        analyzeRemoteImage: (sourceUrl) =>
            imageAnalysis.analyzeRemoteImageForIndexing({ sourceUrl }),
        hasUsageBalanceToStartStep: (userId, requiredUsageMicros) =>
            hasUsageBalanceToStartStep(storage, userId, requiredUsageMicros),
        insufficientCreditsMessage: PROCESSING_INSUFFICIENT_CREDITS_MESSAGE,
        resolveBillingUserId: ({ userId, rowUserId }) =>
            resolveBillingUserIdForEntity({ deps: { userId }, rowUserId }),
        hasMissingVideoMediaSummaries,
        enrichVideoMediaSummaries: (params) =>
            enrichVideoMediaSummaries({
                ...params,
                contentSummaryWorkflow,
                contentBodies: storage.contentBodies,
            }),
        recordSummaryAiConnectionUnavailable: (params) =>
            recordSummaryAiConnectionUnavailable({ ...params, deps: appDeps }),
    })
    const kindleClippings = getKindleClippingsLogic(services)
    const linkedIn = new LinkedInLogic()
    const linkedInProfileImageOperations = {
        hasStoredImageAssetPath: hasStoredImage,
        uploadRemoteProfileImageAssetFromSources: (
            params: Omit<
                Parameters<typeof uploadRemoteProfileImageAssetFromSources>[0],
                'deps'
            >,
        ) =>
            uploadRemoteProfileImageAssetFromSources({
                ...params,
                deps: appDeps,
            }),
    }
    const linkedInProfileEnrichment = new LinkedInProfileEnrichmentLogic({
        ...appDeps,
        ...linkedInProfileImageOperations,
    })
    const linkedInPostEnrichment = new LinkedInPostEnrichmentLogic({
        ...appDeps,
        ...linkedInProfileImageOperations,
        analyzeStoredImage: (path) =>
            imageAnalysis.analyzeTransformedStorageImage({
                path,
                profile: 'analysis',
            }),
    })

    const searchContentApi: SearchContentApiLogic['execute'] = (
        input,
        request,
    ) => searchHandlers.searchWorkflow.searchContentApi(input, request)
    const transcriptionWorkflow = new TranscriptionLogic({
        credentials: storage.elevenLabsCredentials,
        assertCanStartSaveStep:
            contentBilling.assertCanStartSaveStep.bind(contentBilling),
        chargeUsageBalance:
            contentBilling.chargeUsageBalance.bind(contentBilling),
        selfHosted,
    })
    const getLibraryInvalidationListener = () =>
        (processGlobal[libraryInvalidationSlot] ??=
            createLibraryInvalidationListener({
                sentry: services.backendSentry,
                search: storage.search,
            }))
    const viewReadAccess = new ViewReadAccessLogic({
        storage,
        getInvalidationListener: getLibraryInvalidationListener,
    })
    const views = new ViewsLogic({
        db: deps.db,
        services,
        storage,
        resolveViewAccessById:
            viewReadAccess.resolveViewAccessById.bind(viewReadAccess),
        searchWorkflow: {
            resolveViewExpressionContentEntityIds: (input) =>
                searchHandlers.searchWorkflow.resolveViewExpressionContentEntityIds(
                    input,
                ),
        },
        sharingRuntimeWorkflow: {
            normalizeInviteEmails,
            publicSharedResourceContributeGrantRole:
                PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE,
        },
    })
    const isProductionApp =
        getEnv('APP_ENV') === 'production' ||
        getEnv('NODE_ENV') === 'production'
    const catalog = {
        isProductionApp,
        stripePriceIds,
    }
    const couponIds = {
        dev:
            getEnv('STRIPE_ONBOARDING_OFFER_COUPON_ID_DEV') ||
            ONBOARDING_OFFER_COUPON_IDS.dev,
        prod:
            getEnv('STRIPE_ONBOARDING_OFFER_COUPON_ID_PROD') ||
            ONBOARDING_OFFER_COUPON_IDS.prod,
    }

    const webAppOrigin =
        getConfiguredMemexWebAppOrigin() || getDefaultMemexWebAppOrigin()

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
        agentCreateUserWorkflow: {
            serviceToken: getEnv('AGENT_SERVICE_TOKEN'),
            logic: new AgentCreateUserLogic({
                storage: deps.storage,
                services: deps.services,
                users: usersLogic,
                getServerTimestamp: deps.getServerTimestamp,
                initializeUser: (input) =>
                    initializeUser({
                        ...input,
                        grantV1Subscriber: (params) =>
                            v1SubscriberGrant.grantIfEligible(params),
                        storage: deps.storage,
                        services: deps.services,
                    }),
            }),
        },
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
        onboardingOfferWorkflow: {
            getOnboardingOfferDiscountCode: (params) =>
                getOnboardingOfferDiscountCode(params, {
                    isProductionApp,
                    couponIds,
                }),
        },
        revenueCatWebhookWorkflow: {
            expectedToken: getEnv('REVENUECAT_WEBHOOK_AUTH_TOKEN').trim(),
            logic: new EntitlementsRevenueCatWebhookLogic({
                storage: deps.storage,
                services: {},
                users: usersLogic,
                allowSandboxPurchases:
                    !isProductionApp &&
                    getEnv('REVENUECAT_ALLOW_SANDBOX_PURCHASES') === 'true',
            }),
        },
        stripeWebhookWorkflow: {
            webhookSecret: getEnv('STRIPE_WEBHOOK_SECRET'),
            logic: stripeWebhook,
        },
        aiChatWorkflow: new AiChatLogic({
            storage,
            services,
            isOpenRouterApiError: (error): error is OpenRouterApiError =>
                error instanceof OpenRouterApiError,
        }),
        contentProcessingTriggerWorkflow: new ContentProcessingTriggerLogic({
            storage,
        }),
        contentSummaryWorkflow,
        modelBillingWorkflow: new AiBillingLogic(deps),
        aiBillingWorkflow,
        aiProviderGatewayWorkflow: new AiProviderGatewayLogic(deps),
        aiModelCatalogWorkflow: new AIModelCatalogLogic({
            storage: deps.storage,
            services: {
                openRouter: deps.services.openRouter,
                aiIq: new AiIqService(),
            },
        }),
        annotationEnrichmentWorkflow: new AnnotationEnrichmentLogic({
            storage: deps.storage,
            analyzeImage: (input) =>
                imageAnalysis.analyzeTransformedStorageImage(input),
        }),
        blogWebhookWorkflow: {
            logic: new BlogLogic(deps),
            key: getEnv('OUTRANK_WEBHOOK_KEY'),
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
        contentBillingWorkflow: {
            chargeUsageBalance: (params) =>
                contentBilling.chargeUsageBalance(params),
            getTotalRemainingUsageBalanceMicros: (userId) =>
                contentBilling.getTotalRemainingUsageBalanceMicros(userId),
            assertCanStartSaveStep: (userId, requiredUsageMicros) =>
                contentBilling.assertCanStartSaveStep(
                    userId,
                    requiredUsageMicros,
                ),
            getMaxBillablePdfPages: (userId) =>
                contentBilling.getMaxBillablePdfPages(userId),
            resolveLibrarySaveChargeMicros: (params) =>
                contentBilling.resolveLibrarySaveChargeMicros(params),
            hasUsageBalanceToStartStep,
            PROCESSING_INSUFFICIENT_CREDITS_MESSAGE,
            resolveBillingUserIdForEntity,
        },
        socialProfileAssetsWorkflow: {
            buildUnavatarUrl,
            getSocialAvatarAssetPath,
            hasStoredImageAssetPath,
            uploadRemoteProfileImageAssetFromSources,
        },
        mediaEnrichmentWorkflow: {
            RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
            RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
            uploadRemoteImageWithRailwayFallback,
            prepareTranscriptionCharge:
                transcriptionWorkflow.prepareTranscriptionCharge.bind(
                    transcriptionWorkflow,
                ),
            transcribeMediaUrlWithBilling,
            transcribeMediaUrlCandidatesWithBilling,
        },
        bookEnrichmentWorkflow: {
            enrichBook: ({ entity, services }) =>
                new BooksLogic(services.books).enrichBook(entity),
        },
        xSyncWorkflow,
        createXOwnKeysSyncWorkflow: xSyncWorkflow.createLogic,
        railwayDeploymentWebhookWorkflow:
            createRailwayDeploymentWebhookWorkflow({
                backendSentry: services.backendSentry,
                secret: deps.railwayWebhookSecret ?? '',
            }),
        contentEnrichmentWorkflow: {
            enrichAnnotationContent: async (payload, deps) => {
                const module =
                    await import('~/features/annotations/functions/enrich-annotation-content.js')
                return module.enrichAnnotationContent(payload, deps)
            },
            enrichTiktokContent: async (payload, deps) => {
                const module =
                    await import('~/features/tiktok/functions/enrich-tiktok-content.js')
                return module.enrichTiktokContent(payload, deps)
            },
            enrichRumbleContent: async (payload, deps) => {
                const module =
                    await import('~/features/rumble/functions/enrich-rumble-content.js')
                return module.enrichRumbleContent(payload, deps)
            },
            enrichRumbleChannelContent: async (payload, deps) => {
                const module =
                    await import('~/features/rumble/functions/enrich-rumble-content.js')
                return module.enrichRumbleChannelContent(payload, deps)
            },
            enrichFacebookContent: async (payload, deps, collaborators) => {
                const module =
                    await import('~/features/facebook/functions/enrich-facebook-content.js')
                return module.enrichFacebookContent(
                    payload,
                    deps,
                    collaborators,
                )
            },
            enrichImageContent: async (payload, deps) => {
                const module =
                    await import('~/features/images/functions/enrich-image-content.js')
                return module.enrichImageContent(payload, deps)
            },
            enrichBookContent: async (payload, deps) => {
                const module =
                    await import('~/features/books/functions/enrich-book-content.js')
                return module.enrichBookContent(payload, deps)
            },
            enrichYoutubeContent: (payload, deps) => {
                const { appDeps, requestContext } = splitFunctionDeps(deps)
                return new EnrichYoutubeContentLogic({
                    ...appDeps,
                    ports: {
                        recordSummaryAiConnectionUnavailable,
                    },
                }).execute(payload, requestContext)
            },
            enrichYoutubeChannelContent: (payload, deps) =>
                createYoutubeChannelLogic(deps).enrich(payload),
            enrichTwitterContent: enrichTweet,
            enrichTwitterProfileContent: twitterProfileEnrichment.enrich.bind(
                twitterProfileEnrichment,
            ),
            enrichLinkedInContent: (payload, deps) =>
                linkedInPostEnrichment.enrichLinkedInContent(payload, {
                    userId: deps.userId,
                    saveContent: (input) =>
                        deps.sharingRuntimeWorkflow.saveContentEntity(
                            input,
                            deps,
                        ),
                    uploadRemoteImage: (params) =>
                        uploadRemoteImageWithRailwayFallback({
                            ...params,
                            deps,
                            quality: RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
                            maxDimension:
                                RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
                        }),
                    transcribeMedia: (params) =>
                        deps.mediaEnrichmentWorkflow.transcribeMediaUrlCandidatesWithBilling(
                            {
                                ...params,
                                deps,
                                transcriptionWorkflow:
                                    deps.mediaEnrichmentWorkflow,
                            },
                        ),
                }),
            enrichLinkedInProfileContent: (payload, deps) =>
                linkedInProfileEnrichment.enrichLinkedInProfileContent(
                    payload,
                    deps.userId,
                ),
            enrichInstagramContent: (payload, deps) =>
                instagramEnrichment.enrichInstagramContent(payload, {
                    userId: deps.userId,
                    saveContent: (input) =>
                        deps.sharingRuntimeWorkflow.saveContentEntity(
                            input,
                            deps,
                        ),
                }),
            enrichRedditContent,
            enrichSubredditContent,
        },
        imageAnalysisWorkflow,
        imageProxyWorkflow: getImageProxyLogic(services.images),
        prepareImageUploadWorkflow: prepareImageUpload,
        uploadImageWorkflow: (input, deps) =>
            uploadImage.execute({
                input,
                userId: deps.userId,
                saveContentEntity: (payload) =>
                    deps.sharingRuntimeWorkflow.saveContentEntity(
                        payload,
                        deps,
                    ),
                syncSearchContentUserIds: (contentId) =>
                    deps.searchWorkflow.syncSearchContentUserIds({
                        deps,
                        contentId,
                    }),
            }),
        kindleClippingsWorkflow: {
            enrichBooks: (payload, deps) =>
                kindleClippings.enrichBooks({
                    payload,
                    userId: deps.userId,
                    saveBatch: (batch) =>
                        deps.pageInteractionsRuntimeWorkflow.saveContentBatch({
                            payload: batch,
                            deps,
                        }),
                    logger: deps.services.logger,
                    backgroundTaskTracker: deps.backgroundTaskTracker,
                }),
        },
        linkedInWorkflow: {
            savePost: ({ url, waitForIndexing, deps }) =>
                linkedIn.savePost({
                    url,
                    waitForIndexing,
                    saveContent: (input) =>
                        deps.sharingRuntimeWorkflow.saveContentEntity(
                            input,
                            deps,
                        ),
                }),
        },
        mcpRuntimeWorkflow: {
            touchXSyncActivity: (userId) =>
                storage.xSync.touchActivity({ userId, memexUse: true }),
            chargeUsageBalance: (params) =>
                contentBilling.chargeUsageBalance(params),
            discoverActions: (input) =>
                agentActionDiscoveryLogic.discover(input),
            appOrigin: getMcpAppOrigin(),
            shareLinkOrigin: getMcpAppOrigin(),
            ensureSharedLibraryEntryLink,
            executeAction: runAgentAction,
            getFormattedYoutubeTranscript: (deps, youtubeId, options) =>
                createYoutubeTranscriptDataLogic(
                    deps,
                ).getFormattedYoutubeTranscript(
                    deps.userId,
                    youtubeId,
                    options,
                ),
            getYoutubeTranscriptData: (deps, youtubeId, language) =>
                createYoutubeTranscriptDataLogic(deps).getYoutubeTranscriptData(
                    deps.userId,
                    youtubeId,
                    language,
                ),
            isFeatureEnabledForUser,
            listActiveClientSourcesForUser: (userId) =>
                mcpClientSources.listActiveClientSourcesForUser(userId),
            listSharedLibraryEntryLinks,
            searchContentApi,
            updateSharedLibraryEntryLinkPermission,
        },
        contentEnrichmentTiming: getContentEnrichmentTiming(),
        mediaTranscriptionTimingLogs: getMediaTranscriptionTimingLogs(),
        onboardingWorkflow: new OnboardingLogic({
            storage: {},
            services: {},
            users: usersLogic,
        }),
        pageInteractionsRuntimeWorkflow: {
            contentProcessing: {
                createContentProcessingRequest,
                createQueuedContentProcessingChild,
                failCurrentContentProcessingStage,
                findActiveContentProcessingRequestForContentEntity,
                loadContentProcessingRequest,
                markContentProcessingPipelineCompleted,
                markContentProcessingStageCompleted,
                markContentProcessingStageFailedAndContinue,
                markContentProcessingStageRunning,
                markContentProcessingStageSkipped,
                patchContentProcessingResult,
                restartFailedContentProcessingRequestById,
                waitForContentProcessingStage,
            },
            saveBilling: {
                assertCanStartSaveStep:
                    contentBilling.assertCanStartSaveStep.bind(contentBilling),
                chargeUsageBalance:
                    contentBilling.chargeUsageBalance.bind(contentBilling),
                getBaseSaveUsageListPriceMicros,
                getMaxBillablePdfPages:
                    contentBilling.getMaxBillablePdfPages.bind(contentBilling),
                resolveLibrarySaveChargeMicros:
                    contentBilling.resolveLibrarySaveChargeMicros.bind(
                        contentBilling,
                    ),
            },
            createJevEvaluator: (deps) => new JevEvaluationLogic(deps),
            transcribeMediaUrlCandidatesWithBilling,
            saveContentEntity,
            saveContentEntityFunction,
            deleteContentEntity: (input) =>
                deleteContentEntityLogic.execute(input),
            fetchPdfProxy: (input) => fetchPdfProxyLogic.execute(input),
            getContentEntities: (input) =>
                getContentEntitiesLogic.execute(input),
            getReferencesForContentId: (input) =>
                getContentReferencesLogic.getReferences(input),
            getReferencedContentForContentId: (input) =>
                getContentReferencesLogic.getReferencedContent(input),
            getPdfSearchSnippets: (input) =>
                getPdfSearchSnippetsLogic.execute(input),
            transcribeAndPersistContentMedia: ({ deps, ...params }) =>
                savedContentMedia.transcribeAndPersistContentMedia({
                    ...params,
                    userId: deps.userId,
                    transcribe: (input) =>
                        transcribeMediaUrlCandidatesWithBilling({
                            ...input,
                            deps,
                            transcriptionWorkflow: deps.mediaEnrichmentWorkflow,
                        }),
                }),
            saveAnnotationContentEntity: ({
                payload,
                deps,
                saveContentEntity: save,
                processingRequestId,
            }) =>
                annotationSave.saveAnnotationContentEntity({
                    payload,
                    userId: deps.userId,
                    processingRequestId,
                    saveContentEntity: save,
                    operations: {
                        resolveReferences:
                            deps.pageInteractionsRuntimeWorkflow
                                .resolveUnsavedReferencesForSave,
                        completeStage: (params) =>
                            deps.pageInteractionsRuntimeWorkflow.contentProcessing.markContentProcessingStageCompleted(
                                {
                                    ...params,
                                    deps,
                                },
                            ),
                        completePipeline: (params) =>
                            deps.pageInteractionsRuntimeWorkflow.contentProcessing.markContentProcessingPipelineCompleted(
                                {
                                    ...params,
                                    deps,
                                },
                            ),
                        waitForStage: (params) =>
                            deps.pageInteractionsRuntimeWorkflow.contentProcessing.waitForContentProcessingStage(
                                { ...params, deps },
                            ),
                        invokeEnrichment: (params) =>
                            invokeEnrichContentFunction({ ...params, deps }),
                        scheduleEnrichment: (params) =>
                            deps.pageInteractionsRuntimeWorkflow.scheduleEnrichContentInvocation(
                                { ...params, deps },
                            ),
                    },
                }),
            saveContentUrl: ({
                payload,
                deps,
                processingRequestId,
                save,
                fetchPublicUrlContent,
            }) =>
                urlSave.saveContentUrl({
                    payload,
                    userId: deps.userId,
                    processingRequestId,
                    operations: {
                        retrievePage: (params) =>
                            deps.pageInteractionsRuntimeWorkflow.pageRetrieval.retrieve(
                                params,
                                fetchPublicUrlContent,
                            ),
                        buildSavePayloadFromUrlInput: (params) =>
                            deps.pageInteractionsRuntimeWorkflow.urlSave.buildSavePayloadFromUrlInput(
                                params,
                            ),
                        patchProcessingResult: (params) =>
                            deps.pageInteractionsRuntimeWorkflow.contentProcessing.patchContentProcessingResult(
                                { ...params, deps },
                            ),
                        readMemexV1HtmlFallback:
                            deps.pageInteractionsRuntimeWorkflow
                                .readMemexV1HtmlFallback,
                        save,
                    },
                }),
            processQueuedSaveContentBulkImportItem: ({
                deps,
                saveContentEntityWithProcessingRequest,
                ...params
            }) =>
                saveBatch.processQueuedSaveContentBulkImportItem({
                    ...params,
                    failStage: processingOperations(deps).failStage,
                    saveContentEntityWithProcessingRequest: ({
                        userId,
                        ...input
                    }) =>
                        saveContentEntityWithProcessingRequest({
                            ...input,
                            deps: { ...deps, userId },
                        }),
                }),
            refreshSaveContentBulkImportParent: ({ deps, parentRequestId }) =>
                saveBatch.refreshSaveContentBulkImportParent({
                    parentRequestId,
                    operations: processingOperations(deps),
                }),
            saveContentEntityBatch: (payload, deps, save) =>
                saveBatch.saveContentEntityBatch(
                    payload,
                    { ...processingOperations(deps), userId: deps.userId },
                    (item) => save(item, deps),
                ),
            saveContentEntityReceipt: (payload, deps, save) =>
                saveBatch.saveContentEntityReceipt(payload, {
                    createRequest: processingOperations(deps).createRequest,
                    backgroundTaskTracker: deps.backgroundTaskTracker,
                    save: (input) => save({ ...input, deps }),
                }),
            scheduleDirectIndexContentInvocation: ({ deps, ...params }) =>
                saveEnrichment.scheduleDirectIndexContentInvocation({
                    ...params,
                    runtime: indexSavedContent(deps),
                }),
            scheduleEnrichContentInvocation: ({ deps, ...params }) =>
                saveEnrichment.scheduleEnrichContentInvocation({
                    ...params,
                    runtime: {
                        ...indexSavedContent(deps),
                        invokeEnrich: (input) =>
                            invokeEnrichContentFunction({ ...input, deps }),
                    },
                }),
            resolveUnsavedReferencesForSave: (params) =>
                referencedContentSave.resolveUnsavedReferencesForSave(params),
            saveQuotedLinkedInPostViaSaveFlow: (params) =>
                referencedContentSave.saveQuotedLinkedInPostViaSaveFlow(params),
            saveQuotedTweetViaSaveFlow: (params) =>
                referencedContentSave.saveQuotedTweetViaSaveFlow(params),
            normalizePdfViewerSelectorExternalIdForSave: (entity) =>
                pdfSave.normalizeSelectorExternalId(entity),
            uploadInlinePdfSourceForInitialization: (params) =>
                pdfSave.uploadInlineSource(params),
            resolveRequestedSaveTags: (params) =>
                saveTags.resolveRequestedSaveTags(params),
            readMemexV1HtmlFallback: (params) =>
                fallback.readForFailedFetch(params),
            pageRetrieval: new PageContentRetrievalLogic({
                service: deps.services.pageInteractions,
                logger: deps.services.logger,
                backendSentry: deps.services.backendSentry,
                fetchPublicUrlContent,
                evaluate: evaluateJev,
                recordRetrievalSummary: async (requestId, webRetrieval) => {
                    await patchContentProcessingResult({
                        deps,
                        requestId,
                        resultPatch: { webRetrieval },
                    })
                },
                isSelfHosted: Boolean(getEnv('MEMEX_INSTANCE_ID')),
            }),
            mediaTranscriptionQueue: new MediaTranscriptionQueueLogic({
                storage: deps.storage,
                createRequest: (input) =>
                    createContentProcessingRequest({
                        ...input,
                        deps: { storage: deps.storage, userId: input.userId },
                    }),
                completeStage: (input) =>
                    markContentProcessingStageCompleted({ ...input, deps }),
            }),
            enrichment: new SaveContentEnrichmentLogic({
                logger: deps.services.logger,
                storage: deps.storage,
                needsRequiredMediaEnrichment,
                markStageRunning: (input) =>
                    markContentProcessingStageRunning({
                        ...input,
                        deps,
                        stage: 'enrichment',
                    }),
                markStageCompleted: (input) =>
                    markContentProcessingStageCompleted({
                        ...input,
                        deps,
                        stage: 'enrichment',
                    }),
                markStageFailedAndContinue: (input) =>
                    markContentProcessingStageFailedAndContinue({
                        ...input,
                        deps,
                        stage: 'enrichment',
                    }),
                patchResult: async (input) => {
                    await patchContentProcessingResult({ ...input, deps })
                },
                failCurrentStage: (input) =>
                    failCurrentContentProcessingStage({ ...input, deps }),
                isPendingError: (error) =>
                    error instanceof ContentProcessingPendingError,
            }),
            urlSave: new BuildSavePayloadFromUrlInputLogic(deps),
            failureInbox: new AsyncFailureInboxLogic(deps),
            sharing: new SaveContentSharingLogic({ storage: deps.storage }),
            preparation: new SaveContentPreparationLogic({
                storage: deps.storage,
                services: deps.services,
                skipAutoTaggingStage: (input) =>
                    markContentProcessingStageSkipped({
                        ...input,
                        deps,
                        stage: 'auto_tagging',
                    }),
                resolveRequestedSaveTags: (params) =>
                    saveTags.resolveRequestedSaveTags(params),
                uploadInlinePdfSourceForInitialization: (params) =>
                    pdfSave.uploadInlineSource(params),
                buildRequiredSocialIdentitySearchChunks,
                hasRequiredSocialIdentitySearchChunks,
            }),
            getPdfViewerSource: (params) => pdfViewerSource.execute(params),
            patchContentEntityMetadata: (params) =>
                patchContentEntityMetadata.execute(params),
            preparePdfSourceUpload: (params) =>
                preparePdfSourceUpload.execute(params),
            saveContentByUrl: (params) => saveContentByUrlLogic.execute(params),
            saveUserLibraryEntry: (params) =>
                saveUserLibraryEntry.execute(params),
            setAnnotationPrivate: (params) =>
                setAnnotationPrivate.execute(params),
            buildCanonicalChunkReferenceEntity,
            buildRequiredSocialIdentitySearchChunks,
            deleteSearchContentPoints,
            hasRequiredSocialIdentitySearchChunks,
            indexContent,
            listAvailableTags,
            saveContentBatch,
            materializeCanonicalChunks,
            signedStorageUrlConfig: {
                instanceOrigin: resolveEnvValue('MEMEX_PUBLIC_ORIGIN'),
                configuredPublicUrl:
                    resolveEnvValue('MEMEX_PUBLIC_API_URL') ??
                    resolveEnvValue('SITE_URL'),
            },
            syncSearchContentUserIds,
        },
        searchRuntimeWorkflow: {
            resolveLandingDemoOwnerUserId,
            resolveMediaRangeTextFromYoutubeEntity,
            normalizeWebContentEntitiesForResponse,
            markContentProcessingStageCompleted,
            markContentProcessingStageFailed,
            markContentProcessingStageRunning,
            markContentProcessingStageSkipped,
            patchContentProcessingResult,
            isFeatureEnabledForUser,
            executeProviderRuntimeTask,
            recordUserQueryEvent,
            resolveApiRouting,
            clearViewReadAccessCache,
            invalidateViewReadAccessCache,
            assertViewsAccessible: (deps, viewIds) =>
                deps.viewReadAccessWorkflow.assertViewsAccessible(
                    viewIds,
                    deps.userId,
                ),
            executeViewSearch: (deps, input) =>
                deps.viewsWorkflow.executeViewSearch(input, deps),
            createJevEvaluator: (deps) => new JevEvaluationLogic(deps),
            createScopedPageInteractionsStorage: (deps, db, executor) =>
                composePageInteractionsStorage(
                    new PageInteractionsStorage(
                        db,
                        deps.getServerTimestamp,
                        deps.storage.contentBodies,
                        executor,
                    ),
                ),
        },
        redditMediaWorkflow: new RedditMediaLogic({
            storage: { reddit: storage.reddit },
            services: { reddit: services.reddit },
        }),
        searchWorkflow: {
            getLibraryInvalidationListener,
            cache: searchL1Cache,
            directQdrantUserScopeEnabled: config.directQdrantUserScopeEnabled,
            retrieve: (input) => searchHandlers.searchWorkflow.retrieve(input),
            classifyJev: (input) => jevClassifier.classify(input),
            resolveNamedEntityAmbiguityJev: (input) =>
                jevAmbiguity.resolve(input),
            rerankJev: (input) => jevRerank.rerank(input),
            rerankCandidates: (input) => searchRerank.rerankCandidates(input),
            resolveSearchFilterViewKeywords: (input) =>
                searchHandlers.searchWorkflow.resolveSearchFilterViewKeywords(
                    input,
                ),
            resolveViewExpressionContentEntityIds: (input) =>
                searchHandlers.searchWorkflow.resolveViewExpressionContentEntityIds(
                    input,
                ),
            prepareSearchContentChunks: (input) => chunkIndexing.prepare(input),
            syncSearchContentChunks: (input) => chunkIndexing.syncEntity(input),
            searchSessionStore,
            functionRegion,
            collectUserSearchIndexTargets: ({ userId }) =>
                chunkIndexing.collectUserSearchIndexTargets({ userId }),
            deleteSearchContentPoints,
            searchContentApi,
            syncDeletedUserSearchIndex: ({
                ownedContentIds,
                libraryContentIds,
            }) =>
                chunkIndexing.syncDeletedUserSearchIndex({
                    ownedContentIds,
                    libraryContentIds,
                }),
            syncSearchContentUserIds,
        },
        sharingRuntimeWorkflow: {
            getInviteRedirectBaseUrl: createInviteRedirectBaseUrlReader(),
            normalizeInviteEmails,
            publicSharedResourceContributeGrantRole:
                PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE,
            sendSharedResourceInvites: ({ deps, ...params }) =>
                new SharingLogic(deps).sendSharedResourceInvites(params),
            saveContentEntity,
            searchContentApi,
        },
        socialSaveWorkflow: {
            syncSavedSocialPostTargets,
            getFacebookPostData,
            getInstagramPostData: (params) =>
                instagramContentData.getInstagramPostData(params),
            getInstagramProfileData: (params) =>
                instagramContentData.getInstagramProfileData(params),
            getLinkedInCompanySaveData,
            getLinkedInPostSaveData,
            getLinkedInProfileSaveData,
            getRumbleVideoSaveData:
                rumbleSave.getRumbleVideoSaveData.bind(rumbleSave),
            getRumbleChannelSaveData:
                rumbleSave.getRumbleChannelSaveData.bind(rumbleSave),
            getTweetSaveData: (tweetId, deps, provider, prefetchedXPost) =>
                twitter.getTweetSaveData({
                    tweetId,
                    userId: deps.userId,
                    provider,
                    prefetchedXPost,
                }),
            getTwitterProfileData: (
                username,
                deps,
                provider,
                prefetchedXProfile,
            ) =>
                twitter.getTwitterProfileData({
                    username,
                    userId: deps.userId,
                    provider,
                    prefetchedXProfile,
                }),
            mergeFacebookEntityForSave,
            resolveFacebookSourceUrl,
        },
        twitterWorkflow: {
            parseTweetPayload,
            resolveUserXApiAccess,
            enrichTweetVideosWithTranscripts: ({
                deps,
                contentEnrichment,
                ...input
            }) =>
                twitterVideoTranscript.enrich({
                    ...input,
                    userId: deps.userId,
                    collaborators: {
                        saveContent: (payload) =>
                            deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
                                payload,
                                { ...deps, userId: deps.userId ?? null },
                            ),
                        transcribeMediaUrlCandidates: (params) =>
                            contentEnrichment.transcribeMediaUrlCandidatesWithBilling(
                                {
                                    ...params,
                                    deps,
                                    transcriptionWorkflow:
                                        deps.mediaEnrichmentWorkflow,
                                },
                            ),
                        identifySpeakerIds: (params) =>
                            contentEnrichment.identifyTranscriptSpeakerIds({
                                ...params,
                                deps,
                            }),
                        reportAsyncEnrichmentIssue: (params) =>
                            contentEnrichment.reportAsyncEnrichmentIssue(
                                params,
                            ),
                    },
                }),
            fetchTweet: (tweetId, userId) =>
                createTwitterLogic({ storage, services }).fetchTweet(
                    tweetId,
                    userId,
                ),
            getTwitterProfileData: twitter.getTwitterProfileData.bind(twitter),
            hasTwitterImageAsset: twitter.hasTwitterImageAsset.bind(twitter),
            manageXDeveloperCredentials,
            credentialSetup: {
                status: credentialSetup.status.bind(credentialSetup),
                prepare: credentialSetup.prepare.bind(credentialSetup),
                save: (input, deps) =>
                    credentialSetup.save({
                        input,
                        userId: deps.userId,
                        saveCredentials: (credentials) =>
                            manageXDeveloperCredentials(credentials, deps),
                    }),
            },
            resolveBroadcastReplay:
                twitterBroadcast.resolveReplay.bind(twitterBroadcast),
            uploadTwitterImageAsset:
                twitter.uploadTwitterImageAsset.bind(twitter),
            uploadTwitterProfileImageAsset:
                twitter.uploadTwitterProfileImageAsset.bind(twitter),
        },
        userInitializationWorkflow: {
            initializeUser: (input) =>
                initializeUser({
                    ...input,
                    grantV1Subscriber: (params) =>
                        v1SubscriberGrant.grantIfEligible(params),
                }),
        },
        usersWorkflow: {
            deleteUserAccount: new DeleteUserAccountLogic({
                storage,
                services,
                searchIndex: {
                    collectTargets: (userId) =>
                        chunkIndexing.collectUserSearchIndexTargets({ userId }),
                    syncAfterDeletion: (targets) =>
                        chunkIndexing.syncDeletedUserSearchIndex(targets),
                },
            }),
            getUserProfilesByIds: new GetUserProfilesByIdsLogic({ storage }),
            unlinkXProfile: new UnlinkXProfileLogic({ storage, services }),
            updateUserProfile: new UpdateUserProfileLogic({ storage }),
            uploadUserAvatar: new UploadUserAvatarLogic({ storage }),
            uploadUserBanner: new UploadUserBannerLogic({ storage }),
            xProfileSetup: new XProfileSetupLogic({
                storage,
                services,
                resolveUserXApiAccess,
                getServerTimestamp: deps.getServerTimestamp,
            }),
        },
        videoSummaryWorkflow: {
            enrichVideoMediaSummaries,
            hasMissingVideoMediaSummaries,
        },
        youtubeSaveEnrichmentWorkflow: {
            getYoutubeChannelData: (channelId, deps) =>
                createYoutubeChannelLogic(deps).getChannelData(channelId),
            getYoutubeMetadataAndTranscriptForSave: ({ deps, ...input }) =>
                createYoutubeTranscriptDataLogic(
                    deps,
                ).getYoutubeMetadataAndTranscriptForSave({
                    ...input,
                    userId: deps.userId,
                }),
        },
        youtubeTranscriptWorkflow: {
            hydrateStoredTranscript: (entity, deps) =>
                createYoutubeTranscriptDataLogic(
                    deps,
                ).hydrateStoredYoutubeTranscript(entity),
            getMetadata: (deps, ...params) =>
                createYoutubeTranscriptDataLogic(deps).getYoutubeMetadataData(
                    deps.userId,
                    ...params,
                ),
            getCaptions: (input, deps) =>
                createYoutubeTranscriptDataLogic(
                    deps,
                ).getYoutubeTranscriptDataOnly({
                    ...input,
                    userId: deps.userId,
                }),
            transcribeAudio: (input, deps) =>
                createYoutubeTranscriptDataLogic(deps).transcribeYoutubeAudio(
                    input,
                ),
            fetchTranscript: (payload, deps) => {
                const { appDeps, requestContext } = splitFunctionDeps(deps)
                return new FetchYoutubeTranscriptLogic({
                    app: appDeps,
                    getEdgeRuntimeWaitUntil: () =>
                        deps.services.edgeRuntime.getWaitUntil(),
                }).execute(payload, requestContext)
            },
            summarizeTranscript: (
                input,
                { services, contentSummaryWorkflow },
            ) =>
                new YoutubeTranscriptSummaryLogic({
                    services,
                    contentSummaryWorkflow,
                }).summarizeTranscript(input),
        },
        sharingAccessWorkflow,
        tiktokEnrichmentWorkflow: {
            enrichTiktokContent: (payload, userId) =>
                new TiktokLogic({
                    storage,
                    services,
                    contentSummaryWorkflow,
                    contentBillingWorkflow: workflows.contentBillingWorkflow,
                    contentProcessingWorkflow:
                        workflows.contentProcessingWorkflow,
                    imageAnalysisWorkflow,
                    videoSummaryWorkflow: workflows.videoSummaryWorkflow,
                    socialProfileAssetsWorkflow:
                        workflows.socialProfileAssetsWorkflow,
                    fetchVideoCoreData: (videoId, options) =>
                        tiktokVideoFetch.getTiktokVideoCoreData(
                            videoId,
                            options,
                        ),
                    selfHosted,
                }).enrichTiktokContent(payload, userId),
        },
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
        viewsWorkflow: {
            addContentToView: views.addContentToView.bind(views),
            createView: views.createView.bind(views),
            deleteSharedViewLink: views.deleteSharedViewLink.bind(views),
            deleteView: views.deleteView.bind(views),
            executeViewSearch: (input, context) =>
                views.executeViewSearch(input, {
                    userId: context.userId,
                    search: (searchInput, userId) =>
                        context.searchWorkflow.searchContentApi(searchInput, {
                            ...context,
                            userId,
                        }),
                }),
            getView: views.getView.bind(views),
            joinView: views.joinView.bind(views),
            listViews: views.listViews.bind(views),
            removeContentFromView: views.removeContentFromView.bind(views),
            shareView: (input, context) =>
                views.shareView(input, context.userId, (params) =>
                    context.sharingRuntimeWorkflow.sendSharedResourceInvites({
                        ...params,
                        deps: context,
                    }),
                ),
            updateView: views.updateView.bind(views),
        },
        voiceInputWorkflow: new VoiceInputLogic({
            services: deps.services,
            executeProviderRuntimeTask,
        }),
    }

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
    })
    const searchHandlers = bindSearchHandlerWorkflows(deps, workflows)
    return searchHandlers
}

export function bindSearchHandlerWorkflows(
    deps: BackendLogicDeps,
    workflows: BackendWorkflows,
): BackendWorkflows {
    const { storage, services } = deps
    const retrieval = new SearchRetrievalLogic({
        storage,
        services,
        directQueries: storage.search.directQueries,
        directUserScopeEnabled:
            workflows.searchWorkflow.directQdrantUserScopeEnabled,
    })
    const viewKeywordsDeps = {
        viewStorage: storage.searchViewKeywords,
        qdrant: storage.searchQdrant,
    }
    const searchWorkflow: FunctionHandlerDeps['searchWorkflow'] = {
        ...workflows.searchWorkflow,
        retrieve: (input) => retrieval.execute(input),
        resolveSearchFilterViewKeywords: (input) =>
            resolveSearchFilterViewKeywords({ ...input, ...viewKeywordsDeps }),
        resolveViewExpressionContentEntityIds: (input) =>
            resolveViewExpressionContentEntityIds({
                ...input,
                ...viewKeywordsDeps,
            }),
    }
    const searchDeps = { ...deps, ...workflows, searchWorkflow }
    const searchContent = new SearchContentApiLogic({
        ...searchDeps,
        logResponseTiming: getSearchRuntimeConfig().logResponseTiming,
    })
    const streamSearch = new StreamSearchLogic(searchDeps)
    const processPdfEmbeddings = new ProcessPdfEmbeddingsLogic({
        ...searchDeps,
        downloadAnalysisImage: (path) =>
            workflows.imageAnalysisWorkflow.downloadTransformedStorageImage({
                path,
                profile: 'analysis',
            }),
    })
    const searchContentApi = searchContent.execute.bind(searchContent)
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
    }
}

export function createTwitterMediaBackfillWorkflow(
    deps: Pick<
        FunctionHandlerDeps,
        | 'db'
        | 'storage'
        | 'services'
        | 'contentBillingWorkflow'
        | 'mediaEnrichmentWorkflow'
        | 'mediaTranscriptionTimingLogs'
        | 'imageAnalysisWorkflow'
    >,
) {
    const backfill = new TwitterMediaBackfillLogic({
        storage: { twitter: deps.storage.twitter },
        services: { twitter: deps.services.twitter },
        analyzeImage: (path) =>
            deps.imageAnalysisWorkflow.analyzeTransformedStorageImage({
                path,
            }),
        transcribeMediaUrlCandidates: (params) =>
            deps.mediaEnrichmentWorkflow.transcribeMediaUrlCandidatesWithBilling(
                {
                    ...params,
                    deps,
                    transcriptionWorkflow: deps.mediaEnrichmentWorkflow,
                },
            ),
    })
    return backfill.materialize.bind(backfill)
}

export { createNamedEntityIndexingWorkflow } from './create-named-entity-indexing-workflow'
