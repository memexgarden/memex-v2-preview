import { Effect } from 'effect'
import { getPersonalPageStatusEffect } from './get-personal-page-status'
import { normalizeContentEntityForClient } from './normalize-content-entity'
import { openPageWithSidebarEffect } from './open-page-with-sidebar'
import {
    AccountChangedError,
    requireCurrentAccountAccessToken,
} from '@/features/auth/utils/require-current-account'
import { isRejectedCloudRequest } from '@/features/core/utils/is-rejected-cloud-request'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import type {
    SaveContentForCurrentAccount,
    ContentEntityTags,
    CurrentWindowTabImportOutput,
    PageInteractionsBackgroundRemoteInterface,
    PageInteractionsBackgroundState,
    PageInteractionsEvent,
    SavedContentEntityWithJob,
} from './types'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import type {
    AnnotationEntity,
    AutoTaggingRuleEntity,
    TagEntity,
    ContentEntity,
    ContentReferences,
    ContentType,
    PageEntity,
    PdfDocumentPage,
    RedditContentEntity,
    SubstackPostEntity,
    SubredditContentEntity,
    TweetContentEntity,
    TwitterProfileContentEntity,
    YoutubeChannelContentEntity,
    SelectorEntity,
    FailedUrlInboxEntry,
} from '@app/common/features/page-interactions/types'
import { mergeContentReferences } from './merge-content-references'
import { normalizeFailureMessage } from './normalize-failure-message'

import {
    getSpecialTagTypeFromTag,
    getTagTypeFromTag,
    type SpecialTagType,
    type TikTokSaveType,
    type YoutubeShortsSaveType,
    type FacebookReelSaveType,
} from '@app/common/features/page-interactions/constants'
import {
    isDeterministicUserOwnedContentType,
    isSharedContentType,
    isUuidString,
    mapPublicWebContentIdDeterministic,
    mapSharedContentIdDeterministic,
    mapUserOwnedContentIdDeterministic,
} from '@app/common/features/page-interactions/id-policy'
import {
    classifyPublicWebContent,
    type PublicWebScope,
} from '@app/common/features/page-interactions/public-web-detection'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import {
    getContentEntityUrl,
    getContentIdForUrl,
    detectContentType,
} from '@/utils/page-interactions'
import { buildSharedReadPath } from '@app/common/features/sharing/shared-link-url'
import { isUnsupportedFacebookStoryUrl } from '@app/common/utils/url-utils/facebook-url'
import { getTikTokVideoIdFromUrl } from '@app/common/utils/url-utils/tiktok-url'
import { sleep } from '@/utils/sleep'
import { isFetchTransportError } from '@/utils/is-fetch-transport-error'
import { ChatThread } from '@app/common/features/ai-chat/storage/types'
import { PageContent } from '../types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { getMemexUrl } from '@/utils/memex-url-utils'
import { isExtensionCommandBridgeSender } from '@/features/web-extension-api/background/command-bridge'
import { MEMEX_EXTENSION_COMMANDS } from '@app/common/features/web-extension-api/command-bridge-protocol'

import {
    isRetryableTagAttachError,
    TagAttachTargetNotReadyError,
} from './tag-attach-retry'
import { assertUserCanWrite } from '@app/common/features/demo-mode/read-only-error'
import type {
    GetSaveContentBulkImportProgressInput,
    GetSaveContentBulkImportProgressOutput,
    SaveContentBatchInput,
    SaveContentBatchOutput,
    SaveContentItemInput,
    SaveContentInput,
    SaveContentFunctionInput,
    SaveContentBatchResult,
    SaveContentOutput,
    SaveContentReceiptInput,
    SaveContentReceiptOutput,
    SaveContentUnsavedReference,
    AddNoteToContentInput,
    AddNoteToContentOutput,
    PdfSourceStorageReference,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    EnqueueAutoTaggingBackfillInput,
    GetAutoTaggingBackfillEstimateInput,
    ListAutoTaggingBackfillQueueInput,
} from '@app/common/features/auto-tagging/types'
import type { RecentlyUsedTagsStorageInterface } from '../storage/recently-used-tags-storage'
import { isSaveCreditsErrorCode } from '@app/common/features/entitlements/save-insufficient-credits-error'
import {
    RemoteMediaHttpError,
    type RemotePdfSource,
    type RemoteMediaServiceInterface,
} from '../services/remote-media'
import {
    SignedObjectUploadError,
    type SignedObjectUploadStorageInterface,
} from '../storage/signed-object-upload-storage'
import type { PageInteractionsBrowserServiceInterface } from '../services/types'

export interface Deps extends BackgroundModuleDeps {
    browser: PageInteractionsBrowserServiceInterface
    recentlyUsedTagsStorage: RecentlyUsedTagsStorageInterface
    remoteMediaService: RemoteMediaServiceInterface
    signedObjectUploadStorage: SignedObjectUploadStorageInterface
}

const TAG_ATTACH_RETRY_DELAY_MS = 5_000
const TAG_ATTACH_MAX_RETRIES = 10
const SAVE_OUTBOX_ALARM_NAME = 'memex-save-outbox-retry'
const SAVE_OUTBOX_RETRY_INTERVAL_MS = 5 * 60 * 1000
const SAVE_OUTBOX_RETRY_INTERVAL_MINUTES = 5
const SAVE_OUTBOX_REPLAY_BATCH_LIMIT = 25
const SAVE_CONTENT_FETCH_MAX_ATTEMPTS = 3
const SAVE_OUTBOX_MAX_REPLAY_FAILURES = SAVE_CONTENT_FETCH_MAX_ATTEMPTS - 1
const SAVE_OUTBOX_STOPPED_RETRYING_AT = Number.MAX_SAFE_INTEGER

function normalizeContentReferencesForClient(
    references: ContentReferences,
): ContentReferences {
    return {
        ...references,
        contentEntities: references.contentEntities.map((entity) =>
            normalizeContentEntityForClient(entity),
        ),
    }
}

function normalizeSaveContentOutputForClient(
    result: SaveContentOutput,
): SavedContentEntityWithJob {
    const entity = normalizeContentEntityForClient(result.entity)
    const entities = result.entities.map((returnedEntity) =>
        normalizeContentEntityForClient(returnedEntity),
    )

    return {
        ...entity,
        entities,
        ...(result.jobId ? { jobId: result.jobId } : {}),
    }
}

function isSaveContentBatchOutput(
    result: unknown,
): result is SaveContentBatchOutput {
    return Array.isArray((result as SaveContentBatchOutput).results)
}

function isSaveContentOutput(result: unknown): result is SaveContentOutput {
    return (
        isRecordValue(result) &&
        isRecordValue(result.entity) &&
        Array.isArray(result.entities) &&
        typeof result.isNew === 'boolean'
    )
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function getSaveErrorCode(error: unknown): string | undefined {
    const errorCode =
        error != null && typeof error === 'object'
            ? (error as { errorCode?: unknown }).errorCode
            : undefined

    return typeof errorCode === 'string' ? errorCode : undefined
}

function encodeBytesToBase64(bytes: Uint8Array): string {
    let binary = ''
    for (let index = 0; index < bytes.length; index += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
    }
    return btoa(binary)
}

function normalizePdfSourceFileNameCandidate(
    candidate?: string | null,
): string | null {
    const trimmed = candidate?.trim()
    if (!trimmed) {
        return null
    }
    const basename = trimmed.split(/[\\/]/).pop()?.trim()
    if (!basename || basename === '.' || basename === '..') {
        return null
    }
    return basename
}

function decodeContentDispositionFileNameValue(raw: string): string | null {
    const unquoted =
        raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2
            ? raw.slice(1, -1)
            : raw
    if (!unquoted) {
        return null
    }

    const encodedPart = unquoted.includes("''")
        ? unquoted.split("''").slice(1).join("''")
        : unquoted
    try {
        return decodeURIComponent(encodedPart)
    } catch {
        return encodedPart
    }
}

export function extractPdfSourceFileNameFromContentDisposition(
    contentDisposition: string | null | undefined,
): string | null {
    if (!contentDisposition) {
        return null
    }

    const filenameStarMatch = contentDisposition.match(
        /filename\*\s*=\s*([^;]+)/i,
    )
    if (filenameStarMatch?.[1]) {
        const decoded = decodeContentDispositionFileNameValue(
            filenameStarMatch[1].trim(),
        )
        const normalized = normalizePdfSourceFileNameCandidate(decoded)
        if (normalized) {
            return normalized
        }
    }

    const filenameMatch = contentDisposition.match(/filename\s*=\s*([^;]+)/i)
    if (filenameMatch?.[1]) {
        const decoded = decodeContentDispositionFileNameValue(
            filenameMatch[1].trim(),
        )
        const normalized = normalizePdfSourceFileNameCandidate(decoded)
        if (normalized) {
            return normalized
        }
    }

    return null
}

export function inferPdfSourceFileName(params: {
    contentDisposition?: string | null
    sourceUrl: string
}): string | null {
    const fromHeader = extractPdfSourceFileNameFromContentDisposition(
        params.contentDisposition,
    )
    if (fromHeader) {
        return fromHeader
    }

    try {
        const parsedUrl = new URL(params.sourceUrl)
        const lastSegment = parsedUrl.pathname.split('/').pop()
        if (!lastSegment) {
            return null
        }
        return normalizePdfSourceFileNameCandidate(
            decodeURIComponent(lastSegment),
        )
    } catch {
        return null
    }
}

export class PageInteractionsBackground extends LogicWithRPC<
    Deps,
    PageInteractionsBackgroundState,
    PageInteractionsEvent,
    PageInteractionsBackgroundRemoteInterface
> {
    private saveOutboxReplayPromise: Promise<void> | null = null
    private saveOutboxIntervalId: ReturnType<typeof setInterval> | null = null
    private stopSaveOutboxAlarm: (() => void) | undefined
    private pendingTagUsage: Promise<void> = Promise.resolve()

    private ensureContentEntityUuid(id?: string): string {
        return isUuidString(id) ? id : generateUUID()
    }

    private async resolveClientContentEntityId(params: {
        contentType: ContentType
        externalId: string
        requestedId?: string
        publicWebScope?: PublicWebScope
    }): Promise<string> {
        const { contentType, externalId, requestedId, publicWebScope } = params

        if (contentType === 'web' && publicWebScope === 'shared-public-web') {
            return mapPublicWebContentIdDeterministic({ externalId })
        }

        if (isSharedContentType(contentType)) {
            return mapSharedContentIdDeterministic({
                type: contentType,
                externalId,
            })
        }

        if (isDeterministicUserOwnedContentType(contentType)) {
            const userId = (await this.deps.services.auth.getCurrentUser())?.uid
            if (!userId) {
                throw new Error('User ID is required')
            }

            return mapUserOwnedContentIdDeterministic({
                userId,
                type: contentType,
                externalId,
            })
        }

        return this.ensureContentEntityUuid(requestedId)
    }

    private normalizeContentEntityForClient<T extends ContentEntity>(
        entity: T,
    ): T {
        return normalizeContentEntityForClient(entity)
    }

    private normalizeContentReferencesForClient(
        references: ContentReferences,
    ): ContentReferences {
        return normalizeContentReferencesForClient(references)
    }

    private getPublicTokenReadCallOptions(
        publicToken?: string,
    ): { skipJwtCheck: true } | undefined {
        // Public-token reads can proceed without a session. The cloud
        // function service still sends an access token when one is available.
        return publicToken?.trim() ? { skipJwtCheck: true } : undefined
    }

    remoteInterface: PageInteractionsBackgroundRemoteInterface = {
        subscribeToContentProcessingRealtime:
            this.subscribeToContentProcessingRealtime,
        unsubscribeFromContentProcessingRealtime:
            this.unsubscribeFromContentProcessingRealtime,
        subscribeToContentChanges: this.subscribeToContentChanges,
        unsubscribeFromContentChanges: this.unsubscribeFromContentChanges,
        getPersonalPageStatus: this.getPersonalPageStatus,
        getContentInfoByExternalId: this.getContentInfoByExternalId,
        saveCurrentPage: this.saveCurrentPage,
        getCurrentWindowTabImportPreview: this.getCurrentWindowTabImportPreview,
        saveCurrentWindowTabs: this.saveCurrentWindowTabs,
        getSaveContentBulkImportProgress: this.getSaveContentBulkImportProgress,
        saveTweetFromFeed: this.saveTweetFromFeed,
        saveTikTokFromFeed: this.saveTikTokFromFeed,
        saveYoutubeShortFromFeed: this.saveYoutubeShortFromFeed,
        saveFacebookReelFromFeed: this.saveFacebookReelFromFeed,
        uploadPdfSourceForIngestion: this.uploadPdfSourceForIngestion,
        patchContentEntityMetadata: this.patchContentEntityMetadata,
        deletePage: this.deletePage,
        scrollToSelector: this.scrollToSelector,
        setBadgeText: this.setBadgeText,
        getHtmlFromTab: this.getHtmlFromTab,
        getHtmlFromContentEntity: this.getHtmlFromContentEntity,
        createNewTag: this.createNewTag,
        renameTag: this.renameTag,
        deleteTag: this.deleteTag,
        updateTag: this.updateTag,
        getAutoTaggingRules: this.getAutoTaggingRules,
        getAutoTaggingRulesForTagIds: this.getAutoTaggingRulesForTagIds,
        createAutoTaggingRule: this.createAutoTaggingRule,
        updateAutoTaggingRule: this.updateAutoTaggingRule,
        deleteAutoTaggingRule: this.deleteAutoTaggingRule,
        getAutoTaggingBackfillEstimate: this.getAutoTaggingBackfillEstimate,
        enqueueAutoTaggingBackfill: this.enqueueAutoTaggingBackfill,
        listAutoTaggingBackfillQueue: this.listAutoTaggingBackfillQueue,
        addTagRelationship: this.addTagRelationship,
        removeTagFromContentEntity: this.removeTagFromContentEntity,
        saveContentEntityToUserLibrary: this.saveContentEntityToUserLibrary,
        createAnnotation: this.createAnnotation,
        deleteAnnotation: this.deleteAnnotation,
        deleteSelector: this.deleteSelector,
        updateAnnotation: this.updateAnnotation,
        indexAnnotation: this.indexAnnotation,
        getReferencesForContentId: this.getReferencesForContentId,
        getReferencedContentForContentId: this.getReferencedContentForContentId,
        getUserProfilesByIds: this.getUserProfilesByIds,
        createReferenceBetweenContentEntities:
            this.createReferenceBetweenContentEntities,
        getChatThreadsForContentId: this.getChatThreadsForContentId,
        createPageFromData: this.createPageFromData,
        saveContentEntity: this.saveContentEntity,
        saveContentEntityBatch: this.saveContentEntityBatch,
        addNoteToContent: this.addNoteToContent,
        getContentProcessingJobStatus: this.getContentProcessingJobStatus,
        getContentProcessingTranscriptionProgress:
            this.getContentProcessingTranscriptionProgress,
        getActiveContentProcessingJobIdForContentEntity:
            this.getActiveContentProcessingJobIdForContentEntity,
        fetchPdfBytesByUrl: this.fetchPdfBytesByUrl,
        getPdfSearchSnippets: this.getPdfSearchSnippets,
        getPdfDocumentData: this.getPdfDocumentData,
        getPdfViewerSourceUrl: this.getPdfViewerSourceUrl,
        generateContentId: this.generateContentId,
        getTagEntities: this.getTagEntities,
        getAllTagsSorted: this.getAllTagsSorted,
        generateTagId: this.generateTagId,
        getAllTagEntities: this.getAllTagEntities,
        openPageAndScrollToSelector: this.openPageAndScrollToSelector,
        openPageWithSidebar: this.openPageWithSidebar,
        openHelpPage: this.openHelpPage,
        saveSelector: this.saveSelector,
        saveSelectors: this.saveSelectors,
        updateSelector: this.updateSelector,
        getPreferredSummaryChunkContext: this.getPreferredSummaryChunkContext,
        saveAnnotationWithRelationships: this.saveAnnotationWithRelationships,
        setAnnotationPrivate: this.setAnnotationPrivate,
        getAnnotationRepliesForContentId: this.getAnnotationRepliesForContentId,
        getSelectorsByEntityIds: this.getSelectorsByEntityIds,
        getGlobalSelectorsForExternalId: this.getGlobalSelectorsForExternalId,
        getPageTags: this.getPageTags,
        getTagsForContentIds: this.getTagsForContentIds,
        getContentEntities: this.getContentEntities,
        getCurrentUserLibraryEntryIdForContentId:
            this.getCurrentUserLibraryEntryIdForContentId,
        getCurrentUserContentIdForLibraryEntryId:
            this.getCurrentUserContentIdForLibraryEntryId,
        listFailedUrlInboxEntries: this.listFailedUrlInboxEntries,
        upsertFailedUrlInboxEntry: this.upsertFailedUrlInboxEntry,
        deleteFailedUrlInboxEntry: this.deleteFailedUrlInboxEntry,
        deleteFailedUrlInboxEntryByNormalizedUrl:
            this.deleteFailedUrlInboxEntryByNormalizedUrl,
        retryFailedUrlInboxEntry: this.retryFailedUrlInboxEntry,
        events: this.events,
    }

    constructor(deps: Deps) {
        super({
            deps,
            initialState: {
                lastNotifiedUrls: new Map<number, string>(),
            },
        })
    }

    async subscribeToContentProcessingRealtime(params: {
        subscriptionId: string
        jobId: string
    }): Promise<void> {
        this.deps.services.contentProcessingRealtime.subscribe({
            ...params,
            onReady: (ready) => {
                this.events.emitDetached({
                    type: 'contentProcessingRealtimeReady',
                    ...ready,
                })
            },
            onChange: (change) => {
                this.events.emitDetached({
                    type: 'contentProcessingRealtimeChanged',
                    ...change,
                })
            },
            onError: (error) => {
                this.events.emitDetached({
                    type: 'contentProcessingRealtimeError',
                    subscriptionId: error.subscriptionId,
                    jobId: error.jobId,
                    errorMessage: error.error.message,
                })
            },
            onTranscriptionProgress: (update) => {
                this.events.emitDetached({
                    type: 'contentProcessingTranscriptionProgressChanged',
                    ...update,
                })
            },
        })
    }

    async unsubscribeFromContentProcessingRealtime(params: {
        subscriptionId: string
    }): Promise<void> {
        this.deps.services.contentProcessingRealtime.unsubscribe(
            params.subscriptionId,
        )
    }

    private readonly contentChangesSubscriptions = new Map<
        string,
        number | null
    >()
    private readonly pendingContentChangesSubscriptions = new Map<
        string,
        { tabId: number | null; token: symbol }
    >()

    private removeContentChangesSubscriptionsForTab(tabId: number): void {
        for (const [subscriptionId, pending] of this
            .pendingContentChangesSubscriptions) {
            if (pending.tabId === tabId) {
                this.pendingContentChangesSubscriptions.delete(subscriptionId)
            }
        }

        let removed = false
        for (const [subscriptionId, subscriptionTabId] of this
            .contentChangesSubscriptions) {
            if (subscriptionTabId === tabId) {
                this.contentChangesSubscriptions.delete(subscriptionId)
                removed = true
            }
        }

        if (removed && this.contentChangesSubscriptions.size === 0) {
            this.deps.services.contentChangesRealtime.stop()
        }
    }

    async subscribeToContentChanges(params: {
        subscriptionId: string
    }): Promise<void> {
        const tabId = this.rpcContext?.callingTabId ?? null
        const signal = this.signal
        const rpcSignal = this.rpcContext?.signal
        if (signal.aborted || rpcSignal?.aborted) {
            return
        }

        const pendingToken = Symbol('contentChangesSubscription')
        this.pendingContentChangesSubscriptions.set(params.subscriptionId, {
            tabId,
            token: pendingToken,
        })

        let userId: string
        try {
            userId = await this.requireCurrentUserId()
        } catch (error) {
            if (
                this.pendingContentChangesSubscriptions.get(
                    params.subscriptionId,
                )?.token === pendingToken
            ) {
                this.pendingContentChangesSubscriptions.delete(
                    params.subscriptionId,
                )
            }
            throw error
        }

        const currentPending = this.pendingContentChangesSubscriptions.get(
            params.subscriptionId,
        )
        if (currentPending?.token !== pendingToken) {
            return
        }
        this.pendingContentChangesSubscriptions.delete(params.subscriptionId)

        if (signal.aborted || rpcSignal?.aborted) {
            return
        }

        this.contentChangesSubscriptions.set(params.subscriptionId, tabId)
        this.deps.services.contentChangesRealtime.start({
            userId,
            onUpdate: (update) => {
                this.events.emitDetached(
                    update.type === 'changed'
                        ? {
                              type: 'contentEntitiesChanged',
                              entityIds: update.entityIds,
                          }
                        : { type: 'contentEntitiesResyncRequired' },
                )
            },
        })
    }

    async unsubscribeFromContentChanges(params: {
        subscriptionId: string
    }): Promise<void> {
        this.pendingContentChangesSubscriptions.delete(params.subscriptionId)
        this.contentChangesSubscriptions.delete(params.subscriptionId)
        if (this.contentChangesSubscriptions.size === 0) {
            this.deps.services.contentChangesRealtime.stop()
        }
    }

    /** Commands from a Memex web app page, relayed by the content script. */
    private setupCommandBridgeListener() {
        this.registerCleanup(
            this.deps.browser.onRuntimeMessage(
                ({ message, sender, sendResponse }) => {
                    if (
                        message?.type ===
                            MEMEX_EXTENSION_COMMANDS.openPageAndScrollToSelector ||
                        message?.type ===
                            MEMEX_EXTENSION_COMMANDS.openPageWithSidebar
                    ) {
                        if (
                            !isExtensionCommandBridgeSender(
                                sender,
                                this.deps.browser.getRuntimeId(),
                            )
                        ) {
                            sendResponse({
                                status: 'error',
                                message:
                                    'Sender is not a configured Memex instance',
                            })
                            return false
                        }
                        const opening =
                            message.type ===
                            MEMEX_EXTENSION_COMMANDS.openPageWithSidebar
                                ? this.openPageWithSidebar({
                                      url: message.url,
                                  })
                                : this.openPageAndScrollToSelector({
                                      contentId: message.contentId,
                                      selectorId: message.selectorId,
                                      threadId: message.threadId,
                                  })
                        opening
                            .then(() => sendResponse({ status: 'success' }))
                            .catch((e) =>
                                sendResponse({
                                    status: 'error',
                                    message: e.message,
                                }),
                            )
                        return true
                    }
                },
            ),
        )
    }

    protected async onInitialize(): Promise<void> {
        // Add this to catch SPA/History API transitions (YouTube, Twitter, etc.)
        this.registerCleanup(
            this.deps.browser.onHistoryStateUpdated((details) => {
                if (details.frameId !== 0) {
                    return
                }
                this.notifyTabUrlChange(details.tabId, details.url, {
                    isHistoryUpdate: true,
                })
            }),
        )

        this.registerCleanup(
            this.deps.browser.onTabUpdated(({ tabId, changedUrl, url }) => {
                if (!changedUrl || !url) {
                    return
                }

                this.notifyTabUrlChange(tabId, url)
            }),
        )

        this.registerCleanup(
            this.deps.browser.onTabRemoved((tabId) => {
                const lastNotifiedUrls = new Map(this.state.lastNotifiedUrls)
                lastNotifiedUrls.delete(tabId)
                this.setState({ lastNotifiedUrls })
                this.removeContentChangesSubscriptionsForTab(tabId)
            }),
        )

        // Catch the initial commit of a new page to set the baseline URL.
        // This ensures we don't treat redundant load events as SPA transitions.
        this.registerCleanup(
            this.deps.browser.onNavigationCommitted((details) => {
                if (details.frameId !== 0) {
                    return
                }
                this.removeContentChangesSubscriptionsForTab(details.tabId)
                const normalized_url = normalizeUrl(details.url)
                this.setState({
                    lastNotifiedUrls: new Map(this.state.lastNotifiedUrls).set(
                        details.tabId,
                        normalized_url,
                    ),
                })
            }),
        )

        this.registerCleanup(() => {
            this.pendingContentChangesSubscriptions.clear()
            this.contentChangesSubscriptions.clear()
            this.deps.services.contentChangesRealtime.stop()
        })

        this.setupCommandBridgeListener()

        void this.refreshForCurrentUser()
    }

    async refreshForCurrentUser(): Promise<void> {
        this.setupSaveOutboxRetry()
        await this.replayQueuedSaveRequests()
    }

    protected async onCleanup(): Promise<void> {
        if (this.saveOutboxIntervalId != null) {
            clearInterval(this.saveOutboxIntervalId)
            this.saveOutboxIntervalId = null
        }

        this.stopSaveOutboxAlarm?.()
        this.stopSaveOutboxAlarm = undefined
    }

    private async uploadSignedObject(params: {
        signedUploadUrl: string
        bytes: Uint8Array
        mimeType: string
        failureMessage: string
    }): Promise<void> {
        try {
            await this.deps.signedObjectUploadStorage.upload({
                signedUploadUrl: params.signedUploadUrl,
                bytes: params.bytes,
                mimeType: params.mimeType,
            })
        } catch (error) {
            if (error instanceof SignedObjectUploadError) {
                throw new Error(`${params.failureMessage}: ${error.status}`)
            }
            throw error
        }
    }

    async addNoteToContent(
        params: AddNoteToContentInput,
    ): Promise<AddNoteToContentOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'add-note-to-content',
            params,
        )
    }

    private setupSaveOutboxRetry(): void {
        if (this.stopSaveOutboxAlarm || this.saveOutboxIntervalId != null) {
            return
        }

        this.stopSaveOutboxAlarm = this.deps.browser.onRepeatingAlarm(
            (name) => {
                if (name !== SAVE_OUTBOX_ALARM_NAME) {
                    return
                }

                void this.replayQueuedSaveRequests()
            },
        )
        if (this.stopSaveOutboxAlarm) {
            this.deps.browser.createRepeatingAlarm(
                SAVE_OUTBOX_ALARM_NAME,
                SAVE_OUTBOX_RETRY_INTERVAL_MINUTES,
            )
            return
        }

        this.saveOutboxIntervalId = setInterval(() => {
            void this.replayQueuedSaveRequests()
        }, SAVE_OUTBOX_RETRY_INTERVAL_MS)
    }

    private async enqueueFailedSaveRequest(params: {
        payload: SaveContentFunctionInput
        source: 'direct-save' | 'batch-save'
        userId?: string
        errorCode?: string
    }): Promise<void> {
        // Replaying would fail the same way until the user adds credits.
        if (isSaveCreditsErrorCode(params.errorCode)) {
            return
        }

        const userId =
            params.userId ??
            (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return
        }

        try {
            const now = Date.now()
            await this.deps.storage.saveOutbox.enqueueSaveRequest({
                functionName: 'save-content-entity',
                publicOrigin: this.deps.services.runtimeConfig.publicOrigin,
                payload: params.payload,
                userId,
                source: params.source,
                now,
                attemptCount: 0,
                nextRetryAt: now,
            })
        } catch (error) {
            const reportedError =
                error instanceof Error ? error : new Error(String(error))
            this.deps.services.errorHandling.captureError(reportedError, {
                context: 'page-interactions:save-outbox-enqueue',
                errorClass: 'yellow',
            })
        }
    }

    replayQueuedSaveRequests = async (): Promise<void> => {
        if (this.saveOutboxReplayPromise) {
            return this.saveOutboxReplayPromise
        }

        this.saveOutboxReplayPromise =
            this.replayQueuedSaveRequestsOnce().catch((error) => {
                this.deps.services.errorHandling.captureError(
                    error instanceof Error ? error : new Error(String(error)),
                    {
                        context: 'page-interactions:save-outbox-replay',
                        errorClass: 'yellow',
                    },
                )
            })

        try {
            await this.saveOutboxReplayPromise
        } finally {
            this.saveOutboxReplayPromise = null
        }
    }

    private async replayQueuedSaveRequestsOnce(): Promise<void> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return
        }

        const replayStartedAt = Date.now()
        const queuedRequests =
            await this.deps.storage.saveOutbox.listDueSaveRequests({
                userId,
                publicOrigin: this.deps.services.runtimeConfig.publicOrigin,
                now: replayStartedAt,
                leaseUntil: replayStartedAt + SAVE_OUTBOX_RETRY_INTERVAL_MS,
                limit: SAVE_OUTBOX_REPLAY_BATCH_LIMIT,
            })

        for (const queuedRequest of queuedRequests) {
            const session = await this.deps.services.auth.getCurrentSession({
                userId: queuedRequest.userId,
            })
            if (!session?.accessToken) break

            let remainingBatch: SaveContentBatchInput | undefined
            try {
                if (queuedRequest.functionName === 'upload-image') {
                    // Replay only the content-addressed asset. Its selector
                    // may already have been edited or deleted.
                    await this.deps.services.cloudFunctions.call(
                        'upload-image',
                        {
                            ...queuedRequest.payload,
                            skipContentEntitySave: true,
                        },
                        { accessToken: session.accessToken },
                    )
                    await this.deps.storage.saveOutbox.deleteSaveRequest(
                        queuedRequest.id,
                    )
                    continue
                }
                const result =
                    await this.deps.services.cloudFunctions.callFunction(
                        queuedRequest.functionName,
                        queuedRequest.payload,
                        { accessToken: session.accessToken },
                    )

                if (isSaveContentBatchOutput(result)) {
                    const payload = queuedRequest.payload
                    if (
                        !('items' in payload) ||
                        result.results.length !== payload.items.length
                    ) {
                        throw new Error('Invalid queued save batch response')
                    }

                    const failedItems: SaveContentBatchInput['items'] = []
                    let failureMessage: string | undefined
                    for (const [index, item] of result.results.entries()) {
                        if (!item.ok) {
                            if (!isSaveCreditsErrorCode(item.errorCode)) {
                                failedItems.push(payload.items[index])
                                failureMessage ??= item.error
                            }
                            continue
                        }
                        if ('queued' in item) {
                            continue
                        }

                        const entity = this.normalizeContentEntityForClient(
                            item.entity,
                        )
                        this.events.emitDetached({
                            type: item.isNew
                                ? 'entityCreated'
                                : 'entityUpdated',
                            entity,
                        })
                    }
                    if (failedItems.length > 0) {
                        remainingBatch = { ...payload, items: failedItems }
                        throw new Error(failureMessage)
                    }
                } else if (isSaveContentOutput(result)) {
                    const entity = normalizeSaveContentOutputForClient(result)
                    this.events.emitDetached({
                        type: result.isNew ? 'entityCreated' : 'entityUpdated',
                        entity,
                    })
                }

                await this.deps.storage.saveOutbox.deleteSaveRequest(
                    queuedRequest.id,
                )
            } catch (error) {
                if (
                    (queuedRequest.functionName === 'upload-image' &&
                        isRejectedCloudRequest(error)) ||
                    isSaveCreditsErrorCode(getSaveErrorCode(error))
                ) {
                    await this.deps.storage.saveOutbox.deleteSaveRequest(
                        queuedRequest.id,
                    )
                    continue
                }

                const nextReplayFailureCount = queuedRequest.attemptCount + 1
                const now = Date.now()
                // Asset bytes exist only on this device. Back off to hourly
                // retries so a prolonged outage cannot exhaust the save budget.
                const nextRetryAt =
                    queuedRequest.functionName === 'upload-image'
                        ? now +
                          SAVE_OUTBOX_RETRY_INTERVAL_MS *
                              Math.min(12, 2 ** queuedRequest.attemptCount)
                        : nextReplayFailureCount >=
                            SAVE_OUTBOX_MAX_REPLAY_FAILURES
                          ? SAVE_OUTBOX_STOPPED_RETRYING_AT
                          : now
                await this.deps.storage.saveOutbox.markSaveRequestFailed({
                    id: queuedRequest.id,
                    errorMessage: normalizeFailureMessage(error),
                    payload: remainingBatch,
                    now,
                    nextRetryAt,
                })

                const reportedError =
                    error instanceof Error ? error : new Error(String(error))
                this.deps.services.errorHandling.captureError(reportedError, {
                    context: 'page-interactions:save-outbox-replay',
                    errorClass: 'yellow',
                })
            }
        }
        if (queuedRequests.length > 0) {
            this.events.emitDetached({ type: 'queuedSavesReplayed' })
        }
    }

    private notifyTabUrlChange = async (
        tabId: number,
        url: string,
        options: { isHistoryUpdate?: boolean } = {},
    ) => {
        const normalized_url = normalizeUrl(url)
        if (
            normalized_url.startsWith('chrome-extension://') ||
            normalized_url.startsWith('moz-extension://') ||
            normalized_url.startsWith('about:')
        ) {
            return
        }

        const lastNotified = this.state.lastNotifiedUrls.get(tabId)
        if (lastNotified === normalized_url) {
            return
        }

        // Update the state immediately to prevent race conditions
        this.setState({
            lastNotifiedUrls: new Map(this.state.lastNotifiedUrls).set(
                tabId,
                normalized_url,
            ),
        })

        // Strategy 3: Liveness check - ping the content script to see if it's already running
        // If it responds, it's an existing page that just changed its URL (SPA transition)
        const isExistingPage = await this.checkContentScriptAlive(tabId)

        // If it's not an existing page AND not a history update, it's a fresh page load
        // Fresh loads will initialize themselves, so we don't need to notify
        if (!isExistingPage && !options.isHistoryUpdate) {
            return
        }

        this.deps
            .contentScriptRpcClient({ tabId })
            .navigation.handleUrlChanged({
                url,
                wasSPAUpdate: isExistingPage || options.isHistoryUpdate,
            })
            .catch((err) => {
                // Ignore errors (e.g. tab closed or no content script)
            })
    }
    async saveContentEntity(
        params: SaveContentReceiptInput,
    ): Promise<SaveContentReceiptOutput>
    async saveContentEntity(
        params: SaveContentForCurrentAccount,
    ): Promise<SavedContentEntityWithJob>
    async saveContentEntity(
        entity: ContentEntity,
    ): Promise<SavedContentEntityWithJob>
    async saveContentEntity(
        input:
            | SaveContentReceiptInput
            | SaveContentForCurrentAccount
            | ContentEntity,
    ): Promise<SavedContentEntityWithJob | SaveContentReceiptOutput> {
        if (this.isSaveContentReceiptInput(input)) {
            try {
                return await this.deps.services.cloudFunctions.callFunction(
                    'save-content-entity',
                    input,
                )
            } catch (error) {
                await this.enqueueFailedSaveRequest({
                    payload: input,
                    source: 'direct-save',
                    errorCode: getSaveErrorCode(error),
                })
                throw error
            }
        }

        const { expectedUserId, ...params }: SaveContentForCurrentAccount =
            'data' in input
                ? input
                : ({ data: input } satisfies SaveContentInput)
        const isPdfRectangle =
            'type' in params.data &&
            params.data.type === 'selector' &&
            params.data.selector_type === 'image' &&
            params.data.asset_type === 'embedpdf_rectangle_region'
        const owner = isPdfRectangle
            ? await this.deps.services.auth.getCurrentUserWithAccessToken()
            : null
        if (isPdfRectangle && !owner) {
            throw new Error('User is not authenticated')
        }
        const accessToken =
            expectedUserId === undefined
                ? owner?.accessToken
                : await requireCurrentAccountAccessToken(
                      this.deps.services.auth,
                      expectedUserId,
                  )
        let result: SaveContentOutput
        try {
            result = await this.deps.services.cloudFunctions.callFunction(
                'save-content-entity',
                params,
                accessToken ? { accessToken } : undefined,
            )
        } catch (error) {
            if (expectedUserId !== undefined) {
                await this.requireCurrentUserId(expectedUserId)
            }
            await this.enqueueFailedSaveRequest({
                payload: params,
                userId: expectedUserId ?? owner?.uid,
                source: 'direct-save',
                errorCode: getSaveErrorCode(error),
            })
            throw error
        }
        if (expectedUserId !== undefined) {
            await this.requireCurrentUserId(expectedUserId)
        }
        const entity = normalizeSaveContentOutputForClient(result)
        this.events.emitDetached({
            type: result.isNew ? 'entityCreated' : 'entityUpdated',
            entity,
        })
        return entity
    }

    private isSaveContentReceiptInput(
        input: SaveContentReceiptInput | SaveContentItemInput | ContentEntity,
    ): input is SaveContentReceiptInput {
        return 'data' in input && input.responseMode === 'receipt'
    }

    async uploadPdfSourceForIngestion(params: {
        sourceFileName?: string
        bytes: Uint8Array
    }): Promise<PdfSourceStorageReference> {
        const upload = await this.deps.services.cloudFunctions.callFunction(
            'prepare-pdf-source-upload',
            {
                sourceFileName: params.sourceFileName,
            },
        )
        const bytes =
            params.bytes instanceof Uint8Array
                ? params.bytes
                : new Uint8Array(params.bytes)
        await this.uploadSignedObject({
            signedUploadUrl: upload.signedUploadUrl,
            bytes,
            mimeType: 'application/pdf',
            failureMessage: 'Failed to upload PDF source',
        })

        return {
            bucket: upload.bucket,
            temporaryUploadId: upload.temporaryUploadId,
            storagePath: upload.storagePath,
            ...(params.sourceFileName
                ? { sourceFileName: params.sourceFileName }
                : {}),
        }
    }

    async patchContentEntityMetadata(params: {
        contentEntityId: string
        patch: Record<string, unknown>
    }): Promise<void> {
        await this.requireCurrentUserId()
        await this.deps.services.cloudFunctions.callFunction(
            'patch-content-entity-metadata',
            params,
        )
    }

    async saveContentEntityBatch(
        params: SaveContentBatchInput,
    ): Promise<SaveContentBatchOutput> {
        let result: SaveContentBatchOutput
        try {
            result = await this.deps.services.cloudFunctions.callFunction(
                'save-content-entity',
                params,
            )
        } catch (error) {
            await this.enqueueFailedSaveRequest({
                payload: params,
                source: 'batch-save',
                errorCode: getSaveErrorCode(error),
            })
            throw error
        }

        const normalizedResults: SaveContentBatchOutput['results'] = []
        for (const [index, item] of result.results.entries()) {
            if (!item.ok) {
                const failedPayload = params.items[index]
                if (failedPayload) {
                    await this.enqueueFailedSaveRequest({
                        payload: failedPayload,
                        source: 'batch-save',
                        errorCode: item.errorCode,
                    })
                }
                normalizedResults.push(item)
                continue
            }

            if ('queued' in item) {
                normalizedResults.push(item)
                continue
            }

            const entity = this.normalizeContentEntityForClient(item.entity)
            this.events.emitDetached({
                type: item.isNew ? 'entityCreated' : 'entityUpdated',
                entity,
            })

            normalizedResults.push({
                ...item,
                entity,
            })
        }

        return {
            ...(result.bulkImport ? { bulkImport: result.bulkImport } : {}),
            results: normalizedResults,
        }
    }

    async getSaveContentBulkImportProgress(
        params: GetSaveContentBulkImportProgressInput,
    ): Promise<GetSaveContentBulkImportProgressOutput> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return { items: [] }
        }

        return {
            items: await this.deps.storage.pageInteractions.getSaveContentBulkImportProgress(
                {
                    processingRequestIds: params.processingRequestIds,
                    userId,
                },
            ),
        }
    }

    getCurrentWindowTabImportPreview() {
        return this.deps.services.pageInteractions.getCurrentWindowTabImportPreview(
            this.rpcContext?.callingTabId,
        )
    }

    async saveCurrentWindowTabs(params: {
        tabIds: number[]
        tagNames?: string[]
    }): Promise<CurrentWindowTabImportOutput> {
        const requestedTabIds = new Set(params.tabIds)
        const tagNames = [
            ...new Set(
                (params.tagNames ?? [])
                    .map((tagName) => tagName.trim())
                    .filter((tagName) => tagName.length > 0),
            ),
        ]
        const preview = await this.getCurrentWindowTabImportPreview()
        const supportedTabs = preview.supportedTabs.filter((tab) =>
            requestedTabIds.has(tab.tabId),
        )

        if (supportedTabs.length === 0) {
            return { results: [], acceptedTabIds: [] }
        }

        const items = await Promise.all(
            supportedTabs.map(async (tab): Promise<SaveContentItemInput> => {
                const data =
                    await this.deps.services.pageInteractions.getPageEntityDataFromTab(
                        tab.tabId,
                    )
                const url = data.url ?? tab.url
                const title = data.title ?? tab.title

                if (tagNames.length > 0) {
                    return {
                        data: {
                            url,
                            title,
                            ...(data.description != null
                                ? { description: data.description }
                                : {}),
                            ...(data.image_url != null
                                ? { image_url: data.image_url }
                                : {}),
                            ...(data.html != null ? { html: data.html } : {}),
                        },
                        tags: tagNames,
                    }
                }

                return {
                    data: {
                        ...data,
                        url,
                        title,
                    },
                }
            }),
        )

        const result = await this.saveContentEntityBatch({ items })
        return {
            ...result,
            acceptedTabIds: supportedTabs.flatMap((tab, index) =>
                result.results[index]?.ok ? [tab.tabId] : [],
            ),
        }
    }

    private async checkContentScriptAlive(tabId: number): Promise<boolean> {
        try {
            await this.deps
                .contentScriptRpcClient({ tabId })
                .lifecycle.checkLoaded()
            return true
        } catch (e) {
            return false
        }
    }

    private async maybePersistClosedTabSaveFailure(params: {
        url: string
        error: unknown
        failureFallbackSource?: FailedUrlInboxEntry['source']
    }): Promise<void> {
        if (!params.failureFallbackSource) {
            return
        }

        const tabId = this.rpcContext?.callingTabId
        if (tabId == null) {
            return
        }

        const isAlive = await this.checkContentScriptAlive(tabId)
        if (isAlive) {
            return
        }

        const normalizedUrl = normalizeUrl(params.url)
        const contentType = detectContentType(params.url)

        try {
            await this.upsertFailedUrlInboxEntry({
                url: params.url,
                normalized_url: normalizedUrl,
                content_type: contentType,
                source: params.failureFallbackSource,
                failure_code: 'initial-save-failed',
                failure_message: normalizeFailureMessage(params.error),
            })
        } catch (fallbackError) {
            const reportedError =
                fallbackError instanceof Error
                    ? fallbackError
                    : new Error(String(fallbackError))

            this.deps.services.errorHandling.captureError(reportedError, {
                context: 'page-interactions:initial-save-failure-fallback',
                errorClass: 'yellow',
            })
        }
    }

    async setBadgeText(text: string, context?: { tabId?: number }) {
        await this.deps.browser.setBadgeText({
            text,
            tabId: context?.tabId,
        })
    }

    async getHtmlFromContentEntity(contentId: string) {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        const [entityByContentId] = await this.getContentEntities({
            contentIds: [contentId],
            includeHtml: true,
        })
        const libraryContentId = entityByContentId
            ? null
            : await this.deps.storage.pageInteractions.getUserContentIdForLibraryEntryId(
                  { userId, libraryEntryId: contentId },
              )
        const contentEntity =
            entityByContentId ??
            (libraryContentId
                ? (
                      await this.getContentEntities({
                          contentIds: [libraryContentId],
                          includeHtml: true,
                      })
                  )[0]
                : undefined)

        if (!contentEntity) {
            throw new Error(`Content entity not found for ID: ${contentId}`)
        }

        if (contentEntity.type === 'web' || contentEntity.type === 'claude') {
            return (contentEntity as PageEntity).html
        }
        return undefined
    }

    async getHtmlFromTab(_tabId?: number) {
        const tabId = _tabId ?? (await this.deps.browser.getActiveTab())?.id
        if (!tabId) {
            throw new Error('Could not determine current active tab ID')
        }
        const pageContent =
            await this.deps.services.pageInteractions.extractPageContentFromTabId(
                tabId,
            )
        return pageContent.cleanedHtml
    }

    private async savePageData(
        content: ContentEntity & { url: string },
        options: { skipFetchHydration?: boolean } = {},
    ): Promise<SavedContentEntityWithJob> {
        const pageLikeContent = content as Partial<
            PageEntity | SubstackPostEntity
        >
        const pageData = {
            title: pageLikeContent.title ?? '',
            url: content.url,
            type: content.type,
            id: content.id,
            external_id: content.external_id,
            normalized_url: normalizeUrl(content.url),
            ...(pageLikeContent.canonical_url && {
                canonical_url: pageLikeContent.canonical_url,
            }),
            description: pageLikeContent.description ?? '',
            image_url: pageLikeContent.image_url,
            keywords: pageLikeContent.keywords ?? '',
            author: pageLikeContent.author ?? '',
            ...(pageLikeContent.published_at != null && {
                published_at: pageLikeContent.published_at,
            }),
            ...(pageLikeContent.html != null && {
                html: pageLikeContent.html,
            }),
            ...(pageLikeContent.public_web_scope != null && {
                public_web_scope: pageLikeContent.public_web_scope,
            }),
            ...(pageLikeContent.public_web_detection_evidence != null && {
                public_web_detection_evidence:
                    pageLikeContent.public_web_detection_evidence,
            }),
        }
        pageData.id =
            pageData.external_id != null
                ? await this.resolveClientContentEntityId({
                      contentType: pageData.type,
                      externalId: pageData.external_id,
                      requestedId: pageData.id,
                      publicWebScope: pageData.public_web_scope,
                  })
                : this.ensureContentEntityUuid(pageData.id)

        const result = await this.deps.services.cloudFunctions.callFunction(
            'save-content-entity',
            {
                data: pageData as ContentEntity,
                ...(options.skipFetchHydration && {
                    skipFetchHydration: true,
                }),
            },
        )
        return normalizeSaveContentOutputForClient(result)
    }

    private async getOrCreatePage(
        url: string,
        tabId?: number,
        options?: { waitForEnrichment?: boolean; initialTagIds?: string[] },
    ): Promise<ContentEntity> {
        const userId = await this.requireCurrentUserId()
        if (isUnsupportedFacebookStoryUrl(url)) {
            throw new Error('Facebook Stories are not supported at this point')
        }
        let contentType = detectContentType(url)
        if (contentType === 'tiktok' && !getTikTokVideoIdFromUrl(url)) {
            throw new Error('Only TikTok video URLs are supported')
        }
        const externalId = getContentIdForUrl(url)

        const existingEntity =
            contentType === 'web' || contentType === 'substack'
                ? await this.deps.storage.pageInteractions.findContentInUserLibraryByExternalId(
                      externalId,
                      { user_id: userId, includeFullText: false },
                  )
                : await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                      externalId,
                      { user_id: userId, includeFullText: false },
                  )

        if (existingEntity) {
            return this.normalizeContentEntityForClient(existingEntity)
        }

        let pageData: Partial<PageEntity | SubstackPostEntity> = {}
        let pageContent = {} as PageContent
        if (contentType !== 'twitter' && contentType !== 'twitterProfile') {
            const [resolvedPageData, resolvedPageContent] = await Promise.all([
                tabId
                    ? this.deps.services.pageInteractions.getPageEntityDataFromTab(
                          tabId,
                      )
                    : Promise.resolve<Partial<PageEntity | SubstackPostEntity>>(
                          { id: generateUUID() },
                      ),
                tabId
                    ? this.deps.services.pageInteractions.extractPageContentFromTabId(
                          tabId,
                      )
                    : Promise.resolve({} as PageContent),
            ])
            pageData = resolvedPageData
            pageContent = resolvedPageContent
        }
        if (pageData.type === 'substack') {
            contentType = 'substack'
        }

        let input: Partial<ContentEntity> = {}
        const contentEntityId = await this.resolveClientContentEntityId({
            contentType,
            externalId,
            requestedId: pageData.id,
            publicWebScope:
                contentType === 'web' ? pageData.public_web_scope : undefined,
        })

        if (contentType === 'twitter') {
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: 'twitter',
                tag_ids: options?.initialTagIds ?? [],
            }
        } else if (contentType === 'twitterProfile') {
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: 'twitterProfile',
                url,
                tag_ids: options?.initialTagIds ?? [],
            }
        } else if (contentType === 'youtubeChannel') {
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: 'youtubeChannel',
                url,
                tag_ids: options?.initialTagIds ?? [],
                created_at: pageData.created_at,
                updated_at: pageData.updated_at,
            }
        } else if (
            contentType === 'linkedin' ||
            contentType === 'linkedinProfile' ||
            contentType === 'linkedinCompany' ||
            contentType === 'rumble' ||
            contentType === 'rumbleChannel'
        ) {
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: contentType,
                url,
                tag_ids: options?.initialTagIds ?? [],
                created_at: pageData.created_at,
                updated_at: pageData.updated_at,
            } as Partial<ContentEntity>
        } else if (contentType === 'subreddit') {
            const subredditName = externalId.startsWith('subreddit:')
                ? externalId.replace(/^subreddit:/, '')
                : externalId
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: 'subreddit',
                subreddit_name: subredditName,
                url,
                tag_ids: options?.initialTagIds ?? [],
            } as Partial<ContentEntity>
        } else if (contentType === 'reddit') {
            input = {
                ...pageData,
                id: contentEntityId,
                external_id: externalId,
                tag_ids: options?.initialTagIds ?? [],
            }
        } else if (
            contentType === 'youtube' ||
            contentType === 'youtubeShorts'
        ) {
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: contentType,
                url,
                tag_ids: options?.initialTagIds ?? [],
                created_at: pageData.created_at,
                updated_at: pageData.updated_at,
            }
        } else if (contentType === 'tiktok') {
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: 'tiktok',
                tag_ids: options?.initialTagIds ?? [],
            }
        } else if (contentType === 'facebook') {
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: 'facebook',
                url,
                tag_ids: options?.initialTagIds ?? [],
            } as Partial<ContentEntity>
        } else if (contentType === 'instagram') {
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: 'instagram',
                url,
                tag_ids: options?.initialTagIds ?? [],
            } as Partial<ContentEntity>
        } else if (contentType === 'instagramProfile') {
            input = {
                id: contentEntityId,
                external_id: externalId,
                type: 'instagramProfile',
                url,
                author_handle: externalId,
                tag_ids: options?.initialTagIds ?? [],
            } as Partial<ContentEntity>
        } else if (contentType === 'claude') {
            input = {
                ...pageData,
                id: contentEntityId,
                external_id: externalId,
                type: 'claude',
                tag_ids: options?.initialTagIds ?? pageData.tag_ids ?? [],
                ...(pageContent.cleanedHtml != null && {
                    html: pageContent.cleanedHtml,
                }),
            } as Partial<ContentEntity>
        } else if (contentType === 'web' || contentType === 'substack') {
            input = {
                ...pageData,
                id: contentEntityId,
                external_id: externalId,
                type: contentType,
                tag_ids: options?.initialTagIds ?? pageData.tag_ids ?? [],
                ...(pageContent.cleanedHtml != null && {
                    html: pageContent.cleanedHtml,
                }),
            }
        }

        try {
            const shouldSkipFetchHydration =
                (contentType === 'web' || contentType === 'substack') &&
                (pageContent.cleanedHtml?.trim().length ?? 0) > 0
            const result = await this.deps.services.cloudFunctions.callFunction(
                'save-content-entity',
                {
                    data: input as Partial<ContentEntity>,
                    waitForEnrichment: options?.waitForEnrichment,
                    ...(shouldSkipFetchHydration && {
                        skipFetchHydration: true,
                    }),
                },
            )
            const normalizedResult = normalizeSaveContentOutputForClient(result)

            // Step 4: Emit event for UI reactivity
            if (result.isNew) {
                this.events.emitDetached({
                    type: 'entityCreated',
                    entity: normalizedResult,
                })
            } else {
                this.events.emitDetached({
                    type: 'entityUpdated',
                    entity: normalizedResult,
                })
            }

            return normalizedResult
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to save content entity via cloud function',
                { error },
            )
            throw new Error(
                `Failed to save ${contentType} content: ${error instanceof Error ? error.message : String(error)}`,
            )
        }
    }

    async openPageAndScrollToSelector({
        contentId,
        selectorId,
    }: {
        contentId: string
        selectorId: string
        threadId?: ChatThread['id']
    }) {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        const byLibraryId =
            await this.deps.storage.pageInteractions.getContentEntityByUserLibraryId(
                contentId,
                userId,
            )
        const byContentId = byLibraryId
            ? null
            : (
                  await this.deps.storage.pageInteractions.getContentEntitiesByIds(
                      [contentId],
                      { user_id: userId },
                  )
              )[0]
        const byExternalId =
            byLibraryId || byContentId
                ? null
                : await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                      contentId,
                      { user_id: userId },
                  )
        const contentEntity = byLibraryId ?? byContentId ?? byExternalId

        if (!contentEntity) {
            throw new Error(
                `Content entity not found for contentId: ${contentId}`,
            )
        }

        const url =
            contentEntity.type === 'pdf'
                ? getMemexUrl(
                      `${buildSharedReadPath({ contentId: contentEntity.id })}?selectorId=${encodeURIComponent(selectorId)}`,
                  )
                : getContentEntityUrl(
                      contentEntity,
                      this.deps.services.runtimeConfig,
                  )

        if (!url) {
            throw new Error(
                `Could not determine URL for contentId: ${contentId}`,
            )
        }

        const tab = await this.deps.browser.createTab(url)
        if (!tab.id) {
            throw new Error('Failed to create new tab')
        }

        if (contentEntity.type === 'pdf') {
            return
        }

        let isReady = false
        const contentIdForNotes = contentEntity.id
        for (let i = 0; i < 20; i++) {
            try {
                const loadState = await this.deps
                    .contentScriptRpcClient({ tabId: tab.id })
                    .notes.getNotesLoadState({ contentId: contentIdForNotes })
                if (loadState === 'success') {
                    isReady = true
                    break
                }
            } catch (e) {
                // Content script might not be loaded yet
            }
            await sleep(200)
        }

        // if (selector) {
        //     await this.deps
        //         .contentScriptRpcClient({ tabId: tab.id })
        //         .notes.loadThreadMessageSelectors({ threadId })
        // }

        if (isReady) {
            await this.deps
                .contentScriptRpcClient({ tabId: tab.id })
                .ui.anchorAndScrollToSelector({ contentId: selectorId })
        } else {
            const error = new Error(
                `Content script or notes not ready in tab ${tab.id} after retries`,
            )
            this.deps.services.errorHandling.captureError(error, {
                context: 'page-interactions:open-page-and-scroll-to-selector',
                errorClass: 'yellow',
            })
            throw error
        }
    }

    openPageWithSidebar(params: { url: string }): Promise<void> {
        return Effect.runPromise(openPageWithSidebarEffect(this.deps, params))
    }

    async saveTweetFromFeed(params: {
        url: string
        saveType: 'like' | 'retweet' | 'bookmark'
    }): Promise<SaveContentReceiptOutput> {
        return this.saveSocialContentFromFeed({
            ...params,
            responseMode: 'receipt',
        })
    }

    async saveTikTokFromFeed(params: {
        url: string
        saveType: TikTokSaveType
    }): Promise<SaveContentReceiptOutput> {
        return this.saveSocialContentFromFeed({
            ...params,
            responseMode: 'receipt',
        })
    }

    async saveYoutubeShortFromFeed(params: {
        url: string
        saveType: YoutubeShortsSaveType
    }): Promise<SaveContentReceiptOutput> {
        return this.saveSocialContentFromFeed({
            ...params,
            responseMode: 'receipt',
        })
    }

    async saveFacebookReelFromFeed(params: {
        url: string
        saveType: FacebookReelSaveType
    }): Promise<ContentEntity> {
        return this.saveSocialContentFromFeed(params)
    }

    private async saveSocialContentFromFeed(params: {
        url: string
        saveType: SpecialTagType
        responseMode: 'receipt'
    }): Promise<SaveContentReceiptOutput>
    private async saveSocialContentFromFeed(params: {
        url: string
        saveType: SpecialTagType
    }): Promise<ContentEntity>
    private async saveSocialContentFromFeed(params: {
        url: string
        saveType: SpecialTagType
        responseMode?: 'receipt'
    }): Promise<ContentEntity | SaveContentReceiptOutput> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid

        if (!userId) {
            throw new Error('User ID is required')
        }

        const interactionTag =
            await this.deps.storage.pageInteractions.getOrCreateSpecialTagByType(
                userId,
                params.saveType,
            )

        if (params.responseMode === 'receipt') {
            const receipt = await this.saveContentEntity({
                data: { url: params.url },
                tag_ids: [interactionTag.id],
                responseMode: 'receipt',
            })
            void this.recordTagUsage(interactionTag.id).catch((error) => {
                const reportedError =
                    error instanceof Error ? error : new Error(String(error))
                this.deps.services.errorHandling.captureError(reportedError, {
                    context: 'page-interactions:receipt-save-tag-usage',
                    errorClass: 'yellow',
                })
            })
            return receipt
        }

        const entity = await this.saveContentEntity({
            data: {
                url: params.url,
            },
        })

        if (entity?.tag_ids?.includes(interactionTag.id)) {
            await this.recordTagUsage(interactionTag.id)
            return entity
        }

        return this.attachTagToContentWithRetry({
            userId,
            targetId: entity.id,
            savedId: (entity as ContentEntity & { contentEntityId?: string })
                .contentEntityId,
            url: params.url,
            externalId: entity.external_id ?? getContentIdForUrl(params.url),
            tagId: interactionTag.id,
            startSaveIfMissing: false,
        })
    }

    private async resolveTagAttachContentEntityId(params: {
        userId: string
        targetId: string
        url?: string
        externalId?: ContentEntity['external_id']
        savedId?: string
    }): Promise<string> {
        const candidateIds = new Set(
            [params.targetId, params.savedId].filter(
                (value): value is string => !!value && !value.includes('://'),
            ),
        )

        for (const candidateId of candidateIds) {
            const contentEntityId =
                await this.deps.storage.pageInteractions.findContentEntityId(
                    candidateId,
                    { user_id: params.userId },
                )

            if (contentEntityId) {
                return contentEntityId
            }
        }

        const resolvedExternalId =
            params.externalId ??
            (params.url ? getContentIdForUrl(params.url) : undefined)

        if (!resolvedExternalId) {
            throw new TagAttachTargetNotReadyError(
                `Content entity not found for content ${params.targetId}`,
            )
        }

        const contentEntity =
            await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                resolvedExternalId,
                { user_id: params.userId },
            )

        if (contentEntity?.id) {
            return contentEntity.id
        }

        throw new TagAttachTargetNotReadyError(
            `Content entity not found for content ${params.targetId}`,
        )
    }

    private async maybeStartTagTargetSave(params: {
        saveAlreadyStarted: boolean
        startSaveIfMissing: boolean
    }): Promise<boolean> {
        if (!params.startSaveIfMissing || params.saveAlreadyStarted) {
            return params.saveAlreadyStarted
        }

        void this.saveCurrentPage().catch(() => undefined)
        return true
    }

    private async attachTagToContentWithRetry(params: {
        userId: string
        targetId: string
        tagId: string
        name?: string
        url?: string
        externalId?: ContentEntity['external_id']
        savedId?: string
        contentType?: ContentType
        startSaveIfMissing: boolean
        retryIfTargetNotReady?: boolean
    }): Promise<ContentEntity> {
        let lastError: Error | undefined
        let saveStarted = false

        for (let attempt = 0; attempt <= TAG_ATTACH_MAX_RETRIES; attempt += 1) {
            if (attempt > 0) {
                await sleep(TAG_ATTACH_RETRY_DELAY_MS)
            }

            try {
                const resolvedContentEntityId =
                    await this.resolveTagAttachContentEntityId({
                        userId: params.userId,
                        targetId: params.targetId,
                        url: params.url,
                        externalId: params.externalId,
                        savedId: params.savedId,
                    })
                if (params.startSaveIfMissing) {
                    await this.deps.services.cloudFunctions.callFunction(
                        'save-user-library-entry',
                        {
                            contentEntityId: resolvedContentEntityId,
                        },
                    )
                }
                const updatedContentEntity =
                    await this.deps.storage.pageInteractions.addTagToContentEntity(
                        resolvedContentEntityId,
                        params.tagId,
                        { user_id: params.userId },
                    )

                await this.recordTagUsage(params.tagId)
                this.events.emitDetached({
                    type: 'entityUpdated',
                    entity: updatedContentEntity,
                })

                return updatedContentEntity
            } catch (error) {
                const normalizedError =
                    error instanceof Error
                        ? error
                        : new Error(
                              error != null &&
                                  typeof error === 'object' &&
                                  'message' in error &&
                                  typeof error.message === 'string'
                                  ? error.message
                                  : String(error),
                              { cause: error },
                          )
                lastError = normalizedError

                if (
                    !isRetryableTagAttachError(error, {
                        retryIfTargetNotReady:
                            params.retryIfTargetNotReady ?? true,
                    })
                ) {
                    this.deps.services.errorHandling.captureError(
                        normalizedError,
                        {
                            context: 'page-interactions:attach-tag-to-content',
                            errorClass: 'red',
                        },
                    )
                    throw normalizedError
                }

                saveStarted = await this.maybeStartTagTargetSave({
                    saveAlreadyStarted: saveStarted,
                    startSaveIfMissing: params.startSaveIfMissing,
                })

                if (attempt === TAG_ATTACH_MAX_RETRIES) {
                    this.deps.services.errorHandling.captureError(
                        normalizedError,
                        {
                            context: 'page-interactions:attach-tag-to-content',
                            errorClass: 'red',
                        },
                    )
                    throw normalizedError
                }
            }
        }

        throw lastError ?? new Error('Failed to attach tag to content')
    }

    async saveCurrentPage(options?: { waitForEnrichment?: boolean }) {
        const tabId = this.rpcContext?.callingTabId
        if (tabId == null) {
            throw new Error('Tab ID is required')
        }
        const tab = await this.deps.browser.getTab(tabId)
        const url = tab.url
        if (!url) {
            throw new Error('Could not determine the requesting tab URL')
        }
        const entity = await this.getOrCreatePage(url, tabId, options)
        return entity
    }

    async createAnnotation(
        annotation: Omit<AnnotationEntity, 'created_at' | 'updated_at'>,
        targetContentId?: string,
    ) {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid

        if (!userId) {
            throw new Error('User ID is required')
        }

        const payload = { data: annotation } satisfies SaveContentInput
        try {
            await this.deps.services.cloudFunctions.callFunction(
                'save-content-entity',
                payload,
            )
        } catch (error) {
            await this.enqueueFailedSaveRequest({
                payload,
                source: 'direct-save',
                errorCode: getSaveErrorCode(error),
            })
            throw error
        }

        return { id: annotation.id }
    }

    async updateAnnotation({
        annotationContentId,
        updates,
    }: {
        annotationContentId: string
        updates: Partial<Omit<AnnotationEntity, 'created_at' | 'updated_at'>>
    }): Promise<void> {
        const annotationEntity =
            await this.deps.storage.pageInteractions.updateAnnotationEntity(
                annotationContentId,
                updates as AnnotationEntity,
            )

        this.events.emitDetached({
            type: 'entityUpdated',
            entity: {
                ...annotationEntity,
            } as AnnotationEntity,
        })
    }

    async indexAnnotation({
        annotationContentId,
    }: {
        annotationContentId: string
    }): Promise<void> {
        await this.deps.services.cloudFunctions.callFunction('index-content', {
            content_entity_id: annotationContentId,
            force: true,
        })
    }

    async addTagRelationship({
        contentEntityId,
        tagId,
        name,
        url,
        externalId,
        savedId,
        contentType,
        startSaveIfMissing,
    }: {
        contentEntityId?: ContentEntity['id']
        tagId?: TagEntity['id']
        name?: TagEntity['name']
        url?: string
        externalId?: ContentEntity['external_id']
        savedId?: string
        contentType?: ContentType
        startSaveIfMissing?: boolean
    }): Promise<void> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        assertUserCanWrite(userId)

        if (tagId && name) {
            const existingTags =
                await this.deps.storage.pageInteractions.getTagEntities(
                    [tagId],
                    { user_id: userId },
                )
            if (existingTags.length === 0) {
                await this.createNewTag({
                    id: tagId,
                    tagName: name,
                })
            }
        }
        if (!tagId) {
            throw new Error('Tag ID is required')
        }

        const targetContentEntityId = contentEntityId
        if (!targetContentEntityId) {
            throw new Error('Content entity ID is required')
        }

        await this.attachTagToContentWithRetry({
            userId,
            targetId: targetContentEntityId,
            tagId,
            name,
            url:
                url ??
                (targetContentEntityId.includes('://')
                    ? targetContentEntityId
                    : undefined),
            externalId,
            savedId,
            contentType,
            startSaveIfMissing: startSaveIfMissing ?? true,
            retryIfTargetNotReady: startSaveIfMissing ?? true,
        })
    }

    private async saveExistingContentToUserLibrary(params: {
        userId: string
        contentId: string
    }): Promise<ContentEntity> {
        try {
            const { libraryId } =
                await this.deps.services.cloudFunctions.callFunction(
                    'save-user-library-entry',
                    {
                        contentEntityId: params.contentId,
                    },
                )
            const [updatedEntity] =
                await this.deps.storage.pageInteractions.getContentEntitiesByIds(
                    [params.contentId],
                    { user_id: params.userId },
                )
            if (!updatedEntity) {
                throw new Error(
                    `Content entity not found for library entry ${libraryId}`,
                )
            }
            const entity = this.normalizeContentEntityForClient(updatedEntity)

            this.events.emitDetached({
                type: 'entityUpdated',
                entity,
            })

            return entity
        } catch (error) {
            this.deps.services.errorHandling.captureError(error, {
                context: 'page-interactions:save-user-library-entry',
                errorClass: 'red',
            })
            throw error
        }
    }

    async saveContentEntityToUserLibrary(params: {
        contentId: string
    }): Promise<ContentEntity> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        assertUserCanWrite(userId)

        return this.saveExistingContentToUserLibrary({
            userId,
            contentId: params.contentId,
        })
    }

    async removeTagFromContentEntity({
        contentId,
        tagId,
    }: {
        contentId: string
        tagId: string
    }): Promise<void> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        const resolvedContentEntityId =
            await this.deps.storage.pageInteractions.findContentEntityId(
                contentId,
                { user_id: userId },
            )

        if (!resolvedContentEntityId) {
            throw new Error(`Content entity not found for content ${contentId}`)
        }

        const updatedContentEntity =
            await this.deps.storage.pageInteractions.removeTagFromContentEntity(
                resolvedContentEntityId,
                tagId,
                { user_id: userId },
            )
        this.events.emitDetached({
            type: 'entityUpdated',
            entity: updatedContentEntity,
        })
    }

    async deleteAnnotation({
        annotationContentId,
    }: {
        annotationContentId: string
    }): Promise<void> {
        await this.requireCurrentUserId()
        await this.deps.services.cloudFunctions.callFunction(
            'delete-content-entity',
            {
                kind: 'annotation',
                annotationId: annotationContentId,
            },
        )
        this.events.emitDetached({
            type: 'entityDeleted',
            entityId: annotationContentId,
        })
    }

    async deleteSelector({
        selectorContentId,
    }: {
        selectorContentId: string
    }): Promise<void> {
        await this.requireCurrentUserId()
        await this.deps.services.cloudFunctions.callFunction(
            'delete-content-entity',
            {
                kind: 'selector',
                selectorId: selectorContentId,
            },
        )
        this.events.emitDetached({
            type: 'entityDeleted',
            entityId: selectorContentId,
        })
    }

    async deletePage({ pageId }: { pageId: string }): Promise<void> {
        await this.requireCurrentUserId()
        const deletedPage =
            await this.deps.services.cloudFunctions.callFunction(
                'delete-content-entity',
                {
                    kind: 'page',
                    pageId,
                },
            )

        for (const annotationId of deletedPage.deletedAnnotationContentIds) {
            this.events.emitDetached({
                type: 'entityDeleted',
                entityId: annotationId,
            })
        }
        for (const selectorId of deletedPage.deletedSelectorContentIds) {
            this.events.emitDetached({
                type: 'entityDeleted',
                entityId: selectorId,
            })
        }
        this.events.emitDetached({ type: 'entityDeleted', entityId: pageId })
    }

    async createNewTag(params: {
        id?: string
        tagName: string
    }): Promise<{ tagId: string }> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }
        const now = Date.now()
        const suppliedTagId = params.id?.trim()
        assertUserCanWrite(userId)

        const createTagResult =
            await this.deps.storage.pageInteractions.createTagEntity(
                {
                    name: params.tagName,
                    id: suppliedTagId || generateUUID(),
                    created_at: now,
                    updated_at: now,
                },
                userId,
            )
        const [createdTag] =
            await this.deps.storage.pageInteractions.getTagEntities(
                [createTagResult.id],
                { user_id: userId },
            )
        if (!createdTag) {
            throw new Error(
                `Created tag not found for id ${createTagResult.id}`,
            )
        }

        this.events.emitDetached({
            type: 'tagsStorageChanges',
            changes: {
                created: [
                    {
                        id: createdTag.id,
                        data: createdTag,
                        writePending: false,
                    },
                ],
                updated: [],
                deleted: [],
            },
        })

        return { tagId: createTagResult.id }
    }

    async renameTag(params: { tagId: string; name: string }): Promise<void> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }
        await this.deps.storage.pageInteractions.updateTagEntity(
            params.tagId,
            {
                name: params.name,
            },
            userId,
        )
    }

    async deleteTag(params: { tagId: string }): Promise<void> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }
        await this.deps.storage.pageInteractions.deleteTagEntity(
            params.tagId,
            userId,
        )
        this.events.emitDetached({
            type: 'tagsStorageChanges',
            changes: {
                created: [],
                updated: [],
                deleted: [
                    {
                        id: params.tagId,
                        data: undefined as never,
                        writePending: false,
                    },
                ],
            },
        })
    }

    async updateTag(params: {
        tagId: string
        data: Partial<Omit<TagEntity, 'id' | 'created_at'>>
    }): Promise<void> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }
        await this.deps.storage.pageInteractions.updateTagEntity(
            params.tagId,
            params.data,
            userId,
        )

        const tags = await this.deps.storage.pageInteractions.getTagEntities(
            [params.tagId],
            { user_id: userId },
        )
        const updatedTag = tags[0]

        if (updatedTag) {
            this.events.emitDetached({
                type: 'tagsStorageChanges',
                changes: {
                    created: [],
                    updated: [
                        {
                            id: params.tagId,
                            data: updatedTag,
                            writePending: false,
                        },
                    ],
                    deleted: [],
                },
            })
        }
    }

    private async requireCurrentUserId(
        expectedUserId?: string,
    ): Promise<string> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (expectedUserId !== undefined && userId !== expectedUserId) {
            throw new AccountChangedError()
        }
        if (!userId) {
            throw new Error('User ID is required')
        }
        return userId
    }

    async getAutoTaggingRules(): Promise<AutoTaggingRuleEntity[]> {
        const userId = await this.requireCurrentUserId()
        return this.deps.storage.pageInteractions.getAutoTaggingRules({
            user_id: userId,
        })
    }

    async getAutoTaggingRulesForTagIds(params: {
        tagIds: string[]
    }): Promise<AutoTaggingRuleEntity[]> {
        const userId = await this.requireCurrentUserId()
        return this.deps.storage.pageInteractions.getAutoTaggingRulesForTagIds(
            params.tagIds,
            { user_id: userId },
        )
    }

    async createAutoTaggingRule(params: {
        data: {
            tag_id?: string
            add_tag_ids?: string[]
            enabled?: boolean
            text_queries?: string[]
            ai_prompt?: string | null
            content_types?: AutoTaggingRuleEntity['content_types']
            condition_expression?: AutoTaggingRuleEntity['condition_expression']
        }
    }): Promise<{ ruleId: string }> {
        const userId = await this.requireCurrentUserId()
        const result =
            await this.deps.storage.pageInteractions.createAutoTaggingRuleEntity(
                params.data,
                userId,
            )
        return { ruleId: result.id }
    }

    async updateAutoTaggingRule(params: {
        ruleId: string
        data: Partial<
            Pick<
                AutoTaggingRuleEntity,
                | 'tag_id'
                | 'add_tag_ids'
                | 'enabled'
                | 'text_queries'
                | 'ai_prompt'
                | 'content_types'
                | 'condition_expression'
            >
        >
    }): Promise<void> {
        const userId = await this.requireCurrentUserId()
        await this.deps.storage.pageInteractions.updateAutoTaggingRuleEntity(
            params.ruleId,
            params.data,
            userId,
        )
    }

    async deleteAutoTaggingRule(params: { ruleId: string }): Promise<void> {
        const userId = await this.requireCurrentUserId()
        await this.deps.storage.pageInteractions.deleteAutoTaggingRuleEntity(
            params.ruleId,
            userId,
        )
    }

    async getAutoTaggingBackfillEstimate(
        params: GetAutoTaggingBackfillEstimateInput,
    ) {
        return this.deps.services.cloudFunctions.callFunction(
            'get-auto-tagging-backfill-estimate',
            params,
        )
    }

    async enqueueAutoTaggingBackfill(params: EnqueueAutoTaggingBackfillInput) {
        return this.deps.services.cloudFunctions.callFunction(
            'enqueue-auto-tagging-backfill',
            params,
        )
    }

    async listAutoTaggingBackfillQueue(
        params: ListAutoTaggingBackfillQueueInput = {},
    ) {
        return this.deps.services.cloudFunctions.callFunction(
            'list-auto-tagging-backfill-queue',
            params,
        )
    }

    getPersonalPageStatus(params: {
        externalId: string
        normalizedUrl: string
    }): ReturnType<
        PageInteractionsBackgroundRemoteInterface['getPersonalPageStatus']
    > {
        return Effect.runPromise(getPersonalPageStatusEffect(this.deps, params))
    }

    async getContentInfoByExternalId({
        externalId,
        normalizedUrl,
    }: {
        externalId: string
        normalizedUrl?: string
    }): Promise<
        { page: ContentEntity; unsaved: false } | { page: null; unsaved: true }
    > {
        const userId = await this.requireCurrentUserId()
        let existingEntity =
            await this.deps.storage.pageInteractions.findContentInUserLibraryByExternalId(
                externalId,
                { user_id: userId, includeFullText: false },
            )

        if (!existingEntity && normalizedUrl) {
            existingEntity =
                (await this.deps.storage.pageInteractions.getPageInfo(
                    normalizedUrl,
                    { user_id: userId },
                )) ?? undefined
        }

        if (existingEntity) {
            if (existingEntity.type === 'web') {
                const {
                    html: _html,
                    full_text: _fullText,
                    ...pageMetadata
                } = existingEntity as PageEntity
                return {
                    page: this.normalizeContentEntityForClient(
                        pageMetadata as ContentEntity,
                    ),
                    unsaved: false,
                }
            }
            return {
                page: this.normalizeContentEntityForClient(existingEntity),
                unsaved: false,
            }
        }
        return { page: null, unsaved: true }
    }

    async getReferencesForContentId({
        contentId,
        contentIds,
        publicNoteId,
        publicToken,
        sharedResourceId,
        mode,
        noteAuthorScope = 'all',
        includeRelationships = false,
    }: {
        contentId: string
        contentIds?: string[]
        publicNoteId?: string
        publicToken?: string
        sharedResourceId?: string
        mode?: 'content-notes' | 'annotation-relationships'
        noteAuthorScope?: 'own' | 'shared' | 'all'
        includeRelationships?: boolean
    }) {
        if (publicToken?.trim() || publicNoteId?.trim()) {
            return this.normalizeContentReferencesForClient(
                await this.deps.services.cloudFunctions.callFunction(
                    'get-references-for-content-id',
                    {
                        contentId,
                        publicToken,
                        publicNoteId,
                        sharedResourceId,
                        mode,
                        ...(includeRelationships
                            ? { includeRelationships }
                            : {}),
                    },
                    publicNoteId?.trim()
                        ? { skipJwtCheck: true }
                        : this.getPublicTokenReadCallOptions(publicToken),
                ),
            )
        }

        if (!(await this.deps.services.auth.getCurrentUser())?.uid) {
            if (sharedResourceId?.trim()) {
                return this.normalizeContentReferencesForClient(
                    await this.deps.services.cloudFunctions.callFunction(
                        'get-references-for-content-id',
                        {
                            contentId,
                            publicToken,
                            sharedResourceId,
                            mode,
                            ...(includeRelationships
                                ? { includeRelationships }
                                : {}),
                        },
                    ),
                )
            }
            throw new Error('User ID is required')
        }

        if (mode === 'annotation-relationships') {
            return this.normalizeContentReferencesForClient(
                await this.deps.storage.pageInteractions.getAnnotationRelationshipContext(
                    contentIds ?? [contentId],
                ),
            )
        }

        if (noteAuthorScope === 'own') {
            return this.normalizeContentReferencesForClient(
                await this.deps.storage.pageInteractions.getCurrentUserPageAnnotations(
                    contentIds ?? [contentId],
                    {
                        includeRelationships,
                        currentContentEntityId: contentId,
                    },
                ),
            )
        }

        if (noteAuthorScope === 'shared') {
            return this.normalizeContentReferencesForClient(
                await this.deps.storage.pageInteractions.getSocialPageAnnotations(
                    contentIds ?? [contentId],
                    { includeRelationships },
                ),
            )
        }

        const ownReferences =
            await this.deps.storage.pageInteractions.getCurrentUserPageAnnotations(
                contentIds ?? [contentId],
                {
                    includeRelationships,
                    currentContentEntityId: contentId,
                },
            )
        const sharedReferences =
            await this.deps.storage.pageInteractions.getSocialPageAnnotations(
                contentIds ?? [contentId],
                { includeRelationships },
            )

        return this.normalizeContentReferencesForClient(
            mergeContentReferences([ownReferences, sharedReferences]),
        )
    }

    async getAnnotationRepliesForContentId({
        contentId,
    }: {
        contentId: string
    }) {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        return this.normalizeContentReferencesForClient(
            await this.deps.storage.pageInteractions.getAnnotationRepliesForLibraryEntry(
                userId,
                contentId,
            ),
        )
    }

    async getReferencedContentForContentId({
        contentId,
        publicNoteId,
        publicToken,
        sharedResourceId,
    }: {
        contentId: string
        publicNoteId?: string
        publicToken?: string
        sharedResourceId?: string
    }) {
        if (
            publicToken?.trim() ||
            publicNoteId?.trim() ||
            sharedResourceId?.trim()
        ) {
            return this.normalizeContentReferencesForClient(
                await this.deps.services.cloudFunctions.callFunction(
                    'get-referenced-content-for-content-id',
                    {
                        contentId,
                        publicNoteId,
                        publicToken,
                        sharedResourceId,
                    },
                    publicNoteId?.trim()
                        ? { skipJwtCheck: true }
                        : this.getPublicTokenReadCallOptions(publicToken),
                ),
            )
        }

        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }
        return this.normalizeContentReferencesForClient(
            await this.deps.storage.pageInteractions.getReferencedContentForUserLibraryEntry(
                userId,
                contentId,
            ),
        )
    }

    async getUserProfilesByIds(params: { userIds: string[] }) {
        return this.deps.services.cloudFunctions.callFunction(
            'get-user-profiles-by-ids',
            {
                userIds: params.userIds,
            },
        )
    }

    async createReferenceBetweenContentEntities({
        sourceContentId,
        targetContentId,
    }: {
        sourceContentId: string
        targetContentId: string
    }) {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        return this.deps.storage.pageInteractions.createReferenceBetweenUserLibraryEntriesByContentId(
            userId,
            sourceContentId,
            targetContentId,
        )
    }

    async getChatThreadsForContentId({ contentId }: { contentId: string }) {
        const userId = await this.requireCurrentUserId()
        return this.deps.storage.pageInteractions.getChatThreadsForContentId(
            userId,
            contentId,
        )
    }

    async createPageFromData({
        data,
        html,
        failureFallbackSource,
        skipFetchHydration,
    }: {
        data: Partial<ContentEntity> & { url: string }
        html?: string
        failureFallbackSource?: FailedUrlInboxEntry['source']
        skipFetchHydration?: boolean
    }): Promise<ContentEntity> {
        const url = data.url
        if (typeof url !== 'string' || !url.trim()) {
            throw new Error('A page URL is required')
        }
        try {
            const userId = await this.requireCurrentUserId()
            if (isUnsupportedFacebookStoryUrl(url)) {
                throw new Error(
                    'Facebook Stories are not supported at this point',
                )
            }
            const contentType = detectContentType(url)
            if (contentType === 'tiktok' && !getTikTokVideoIdFromUrl(url)) {
                throw new Error('Only TikTok video URLs are supported')
            }
            const contentId = getContentIdForUrl(url)

            if (contentType === 'twitter') {
                const existingEntity =
                    await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                        contentId,
                        { user_id: userId },
                    )
                if (existingEntity) {
                    return existingEntity
                }

                const twitterData = data as TweetContentEntity
                const result =
                    await this.deps.services.cloudFunctions.callFunction(
                        'save-content-entity',
                        {
                            data: {
                                ...twitterData,
                                id: await this.resolveClientContentEntityId({
                                    contentType: 'twitter',
                                    externalId: contentId,
                                    requestedId: twitterData.id,
                                }),
                                external_id: contentId,
                                user_id: twitterData.user_id || '',
                                type: 'twitter',
                                tag_ids: twitterData.tag_ids || [],
                                created_at: Date.now(),
                                updated_at: Date.now(),
                            } as TweetContentEntity,
                        },
                    )
                const entity = normalizeSaveContentOutputForClient(result)

                this.events.emitDetached({ type: 'entityCreated', entity })
                return entity
            }

            if (contentType === 'twitterProfile') {
                const existingEntity =
                    await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                        contentId,
                        { user_id: userId },
                    )
                if (existingEntity) {
                    return existingEntity
                }

                const twitterProfileData =
                    data as Partial<TwitterProfileContentEntity>
                const result =
                    await this.deps.services.cloudFunctions.callFunction(
                        'save-content-entity',
                        {
                            data: {
                                ...twitterProfileData,
                                id: await this.resolveClientContentEntityId({
                                    contentType: 'twitterProfile',
                                    externalId: contentId,
                                    requestedId: twitterProfileData.id,
                                }),
                                external_id: contentId,
                                url,
                                user_id: twitterProfileData.user_id || '',
                                type: 'twitterProfile',
                                tag_ids: twitterProfileData.tag_ids || [],
                                created_at: Date.now(),
                                updated_at: Date.now(),
                            } as TwitterProfileContentEntity,
                        },
                    )
                const entity = this.normalizeContentEntityForClient(
                    result.entity,
                )

                this.events.emitDetached({ type: 'entityCreated', entity })
                return entity
            }

            if (contentType === 'youtubeChannel') {
                const existingEntity =
                    await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                        contentId,
                        { user_id: userId },
                    )
                if (existingEntity) {
                    return existingEntity
                }

                const youtubeChannelData =
                    data as Partial<YoutubeChannelContentEntity>
                const result =
                    await this.deps.services.cloudFunctions.callFunction(
                        'save-content-entity',
                        {
                            data: {
                                ...youtubeChannelData,
                                id: await this.resolveClientContentEntityId({
                                    contentType: 'youtubeChannel',
                                    externalId: contentId,
                                    requestedId: youtubeChannelData.id,
                                }),
                                external_id: contentId,
                                url,
                                user_id: youtubeChannelData.user_id || '',
                                type: 'youtubeChannel',
                                tag_ids: youtubeChannelData.tag_ids || [],
                                created_at: Date.now(),
                                updated_at: Date.now(),
                            } as YoutubeChannelContentEntity,
                        },
                    )
                const entity = this.normalizeContentEntityForClient(
                    result.entity,
                )

                this.events.emitDetached({ type: 'entityCreated', entity })
                return entity
            }

            if (contentType === 'subreddit') {
                const existingEntity =
                    await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                        contentId,
                        { user_id: userId },
                    )
                if (existingEntity) {
                    return existingEntity
                }

                const subredditData = data as Partial<SubredditContentEntity>
                const subredditName = contentId.startsWith('subreddit:')
                    ? contentId.replace(/^subreddit:/, '')
                    : contentId
                const result =
                    await this.deps.services.cloudFunctions.callFunction(
                        'save-content-entity',
                        {
                            data: {
                                ...subredditData,
                                id: await this.resolveClientContentEntityId({
                                    contentType: 'subreddit',
                                    externalId: contentId,
                                    requestedId: subredditData.id,
                                }),
                                external_id: contentId,
                                url,
                                user_id: subredditData.user_id || '',
                                type: 'subreddit',
                                subreddit_name:
                                    subredditData.subreddit_name ??
                                    subredditName,
                                tag_ids: subredditData.tag_ids || [],
                                created_at: Date.now(),
                                updated_at: Date.now(),
                            } as SubredditContentEntity,
                        },
                    )
                const entity = this.normalizeContentEntityForClient(
                    result.entity,
                )

                this.events.emitDetached({ type: 'entityCreated', entity })
                return entity
            }

            if (contentType === 'tiktok') {
                const existingEntity =
                    await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                        contentId,
                        { user_id: userId },
                    )
                if (existingEntity) {
                    return existingEntity
                }

                const result =
                    await this.deps.services.cloudFunctions.callFunction(
                        'save-content-entity',
                        {
                            data: {
                                id: await this.resolveClientContentEntityId({
                                    contentType: 'tiktok',
                                    externalId: contentId,
                                    requestedId: (data as { id?: string }).id,
                                }),
                                external_id: contentId,
                                user_id: (data as ContentEntity).user_id || '',
                                type: 'tiktok',
                                tag_ids: (data as ContentEntity).tag_ids || [],
                                created_at: Date.now(),
                                updated_at: Date.now(),
                            } as ContentEntity,
                        },
                    )
                const entity = this.normalizeContentEntityForClient(
                    result.entity,
                )

                this.events.emitDetached({ type: 'entityCreated', entity })
                return entity
            }

            if (contentType === 'reddit') {
                const existingEntity =
                    await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                        contentId,
                        { user_id: userId },
                    )
                if (existingEntity) {
                    return existingEntity
                }

                const redditData = data as RedditContentEntity
                const result =
                    await this.deps.services.cloudFunctions.callFunction(
                        'save-content-entity',
                        {
                            data: {
                                ...redditData,
                                id: await this.resolveClientContentEntityId({
                                    contentType: 'reddit',
                                    externalId: contentId,
                                    requestedId: redditData.id,
                                }),
                                external_id: contentId,
                                url,
                                user_id: redditData.user_id || '',
                                type: 'reddit',
                                tag_ids: redditData.tag_ids || [],
                                created_at: Date.now(),
                                updated_at: Date.now(),
                            } as RedditContentEntity,
                        },
                    )
                const entity = this.normalizeContentEntityForClient(
                    result.entity,
                )

                this.events.emitDetached({ type: 'entityCreated', entity })
                return entity
            }

            if (contentType === 'facebook') {
                const existingEntity =
                    await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                        contentId,
                        { user_id: userId },
                    )
                if (existingEntity) {
                    return existingEntity
                }

                const result =
                    await this.deps.services.cloudFunctions.callFunction(
                        'save-content-entity',
                        {
                            data: {
                                id: await this.resolveClientContentEntityId({
                                    contentType: 'facebook',
                                    externalId: contentId,
                                    requestedId: (data as { id?: string }).id,
                                }),
                                external_id: contentId,
                                user_id: (data as ContentEntity).user_id || '',
                                type: 'facebook',
                                url,
                                tag_ids: (data as ContentEntity).tag_ids || [],
                                created_at: Date.now(),
                                updated_at: Date.now(),
                            } as ContentEntity,
                        },
                    )
                const entity = this.normalizeContentEntityForClient(
                    result.entity,
                )

                this.events.emitDetached({ type: 'entityCreated', entity })
                return entity
            }

            if (
                contentType === 'instagram' ||
                contentType === 'instagramProfile' ||
                contentType === 'linkedin' ||
                contentType === 'linkedinProfile' ||
                contentType === 'linkedinCompany' ||
                contentType === 'rumble' ||
                contentType === 'rumbleChannel'
            ) {
                const existingEntity =
                    await this.deps.storage.pageInteractions.findPageEntityByExternalId(
                        contentId,
                        { user_id: userId },
                    )
                if (existingEntity) {
                    return existingEntity
                }

                const result =
                    await this.deps.services.cloudFunctions.callFunction(
                        'save-content-entity',
                        {
                            data: {
                                ...data,
                                id: await this.resolveClientContentEntityId({
                                    contentType,
                                    externalId: contentId,
                                    requestedId: data.id,
                                }),
                                external_id: contentId,
                                url,
                                user_id: data.user_id || '',
                                type: contentType,
                                tag_ids: data.tag_ids || [],
                                created_at: Date.now(),
                                updated_at: Date.now(),
                            } as ContentEntity,
                        },
                    )
                const entity = normalizeSaveContentOutputForClient(result)

                this.events.emitDetached({ type: 'entityCreated', entity })
                return entity
            }

            const publicWebDetection =
                contentType === 'web' &&
                (data as Partial<ContentEntity>).type !== 'substack' &&
                !(data as Partial<PageEntity>).public_web_scope &&
                html?.trim()
                    ? classifyPublicWebContent({ pageUrl: url, html })
                    : null
            const pageLikeContentType =
                (data as Partial<ContentEntity>).type === 'substack' ||
                contentType === 'substack'
                    ? 'substack'
                    : 'web'

            const pageData = {
                ...data,
                user_id: (data as ContentEntity).user_id || '',
                type:
                    contentType === 'youtube' || contentType === 'youtubeShorts'
                        ? contentType
                        : contentType === 'claude'
                          ? 'claude'
                          : pageLikeContentType,
                external_id: contentId,
                ...(publicWebDetection
                    ? {
                          public_web_scope: publicWebDetection.scope,
                          public_web_detection_evidence:
                              publicWebDetection.evidence,
                      }
                    : {}),
            } as unknown as PageEntity | SubstackPostEntity

            pageData.id = await this.resolveClientContentEntityId({
                contentType: pageData.type,
                externalId: contentId,
                requestedId: pageData.id,
                publicWebScope: pageData.public_web_scope,
            })

            const pageEntity = await this.savePageData(
                {
                    ...pageData,
                    ...(html != null && { html }),
                },
                {
                    skipFetchHydration:
                        skipFetchHydration === true ||
                        ((html?.trim().length ?? 0) > 0 &&
                            (pageLikeContentType === 'web' ||
                                pageLikeContentType === 'substack')),
                },
            )
            this.events.emitDetached({
                type: 'entityCreated',
                entity: pageEntity,
            })

            return pageEntity
        } catch (error) {
            await this.maybePersistClosedTabSaveFailure({
                url,
                error,
                failureFallbackSource,
            })
            throw error
        }
    }

    async fetchPdfBytesByUrl(params: { url: string }): Promise<{
        pdfBase64: string
        sourceUrl: string
        sourceFileName?: string
    }> {
        const sourceUrl = params.url.trim()
        if (!sourceUrl) {
            throw new Error('PDF URL is required')
        }

        let remotePdf: RemotePdfSource
        try {
            remotePdf =
                await this.deps.remoteMediaService.fetchPdfSource(sourceUrl)
        } catch (error) {
            if (
                error instanceof RemoteMediaHttpError &&
                error.operation === 'pdf'
            ) {
                throw new Error(
                    `Failed to fetch PDF (${error.status} ${error.statusText})`,
                )
            }
            throw error
        }
        const bytes = remotePdf.bytes
        if (bytes.byteLength === 0) {
            throw new Error('Fetched PDF is empty')
        }

        const resolvedSourceUrl = remotePdf.resolvedSourceUrl
        const sourceFileName = inferPdfSourceFileName({
            contentDisposition: remotePdf.contentDisposition,
            sourceUrl: resolvedSourceUrl,
        })

        return {
            pdfBase64: encodeBytesToBase64(bytes),
            sourceUrl: resolvedSourceUrl,
            ...(sourceFileName ? { sourceFileName } : {}),
        }
    }

    async getPdfSearchSnippets(params: {
        contentIds: string[]
        query?: string
        limitPerContent?: number
        snippetLength?: number
    }): Promise<
        Record<
            string,
            Array<{
                pageNumber: number
                text: string
            }>
        >
    > {
        const result = await this.deps.services.cloudFunctions.callFunction(
            'get-pdf-search-snippets',
            params,
        )
        return result.snippetsByContentId
    }

    async getPdfDocumentData(params: {
        contentId: string
        publicToken?: string
        sharedResourceId?: string
    }): Promise<{ entity: ContentEntity | null; pages: PdfDocumentPage[] }> {
        if (params.publicToken?.trim() || params.sharedResourceId?.trim()) {
            const [entity] = await this.getContentEntities({
                contentIds: [params.contentId],
                publicToken: params.publicToken,
                sharedResourceId: params.sharedResourceId,
            })
            return {
                entity: entity ?? null,
                pages: [],
            }
        }

        const userId = await this.requireCurrentUserId()
        const { entity, pages } =
            await this.deps.storage.pageInteractions.getPdfDocumentData(
                params.contentId,
                { user_id: userId },
            )
        return {
            entity: entity ?? null,
            pages,
        }
    }

    async getPdfViewerSourceUrl(params: {
        contentId: string
        publicToken?: string
        sharedResourceId?: string
    }): Promise<{ sourceUrl: string | null }> {
        return this.deps.services.cloudFunctions.callFunction(
            'get-pdf-viewer-source',
            params,
            this.getPublicTokenReadCallOptions(params.publicToken),
        )
    }

    async getTagEntities({
        tag_ids,
    }: {
        tag_ids: string[]
    }): Promise<TagEntity[]> {
        const userId = await this.requireCurrentUserId()
        return this.deps.storage.pageInteractions.getTagEntities(tag_ids, {
            user_id: userId,
        })
    }

    async getAllTagsSorted(): Promise<TagEntity[]> {
        try {
            await this.deps.services.auth.refreshIdToken()
        } catch {
            return []
        }

        const userId = await this.requireCurrentUserId()
        const recentlyUsedTagIds = await this.getRecentlyUsedTags()
        const allTags =
            await this.deps.storage.pageInteractions.getAllTagsSortedByLastUsed(
                { recentlyUsedTagIds },
                { user_id: userId },
            )
        return allTags.filter(
            (tag) =>
                tag.type !== 'folder' &&
                getSpecialTagTypeFromTag(tag) == null &&
                getTagTypeFromTag(tag) == null,
        )
    }

    async generateContentId(): Promise<string> {
        return generateUUID()
    }

    async generateTagId(): Promise<string> {
        return this.deps.storage.pageInteractions.generateTagId()
    }

    async getAllTagEntities(): Promise<TagEntity[]> {
        const userId = await this.requireCurrentUserId()
        return this.deps.storage.pageInteractions.getAllTagEntities({
            user_id: userId,
        })
    }

    private async getRecentlyUsedTags(): Promise<string[]> {
        return this.deps.recentlyUsedTagsStorage.getTagIds()
    }

    private recordTagUsage(tagId: string): Promise<void> {
        const update = this.pendingTagUsage
            .catch(() => undefined)
            .then(async () => {
                const existing = await this.getRecentlyUsedTags()
                const updated = [
                    tagId,
                    ...existing.filter((id) => id !== tagId),
                ]
                await this.deps.recentlyUsedTagsStorage.setTagIds(
                    updated.slice(0, 50),
                )
            })
        this.pendingTagUsage = update
        return update
    }

    async scrollToSelector(contentId: string, context?: { tabId?: number }) {
        return this.deps.services.pageInteractions.scrollToSelector(
            contentId,
            context?.tabId,
        )
    }

    async openHelpPage() {
        this.deps.browser.openExtensionPage('options.html#help')
    }

    async saveSelector(params: {
        selector: SelectorEntity
        sourceContentId?: string
    }): Promise<void> {
        await this.deps.services.cloudFunctions.callFunction(
            'save-content-entity',
            {
                data: params.selector,
                sourceContentId: params.sourceContentId,
            },
        )
    }
    async saveSelectors(params: {
        selectors: Array<{
            selector: SelectorEntity
            sourceContentId?: string
        }>
    }): Promise<SaveContentBatchResult[]> {
        const payload: SaveContentBatchInput = {
            items: params.selectors.map(({ selector, sourceContentId }) => ({
                data: selector,
                sourceContentId,
            })),
        }
        const result = await this.deps.services.cloudFunctions.callFunction(
            'save-content-entity',
            payload,
        )

        return result.results
    }
    async updateSelector(params: { selector: SelectorEntity }): Promise<void> {
        const userId = await this.requireCurrentUserId()
        await this.deps.storage.pageInteractions.updateSelector({
            userId,
            selector: params.selector,
        })
    }

    async getPageTags(params: { contentId: string }): Promise<string[]> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return []
        }

        const entities =
            await this.deps.storage.pageInteractions.getContentEntitiesByIds(
                [params.contentId],
                { user_id: userId },
            )
        return entities[0]?.tag_ids ?? []
    }

    async getTagsForContentIds(params: {
        contentIds: string[]
    }): Promise<Record<string, ContentEntityTags>> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return {}
        }

        const uniqueContentIds = [
            ...new Set(params.contentIds.filter(isUuidString)),
        ]
        if (uniqueContentIds.length === 0) {
            return {}
        }

        const tagsByContentId =
            await this.deps.storage.pageInteractions.getCanonicalTagsForContentIds(
                userId,
                uniqueContentIds,
            )

        const result: Record<string, ContentEntityTags> = {}
        for (const contentId of uniqueContentIds) {
            const tags = tagsByContentId.get(contentId)
            result[contentId] = {
                tagIds: tags?.tagIds ?? [],
                tagRatings: tags?.tagRatings ?? {},
            }
        }
        return result
    }

    async getContentEntities(params: {
        contentIds: string[]
        includeHtml?: boolean
        includeTranscript?: boolean
        includeSelectors?: boolean
        publicNoteId?: string
        publicToken?: string
        sharedResourceId?: string
    }): Promise<ContentEntity[]> {
        if (
            params.publicToken?.trim() ||
            params.publicNoteId?.trim() ||
            params.sharedResourceId?.trim()
        ) {
            const entities =
                await this.deps.services.cloudFunctions.callFunction(
                    'get-content-entities',
                    {
                        contentIds: params.contentIds,
                        includeHtml: params.includeHtml,
                        includeTranscript: params.includeTranscript,
                        publicNoteId: params.publicNoteId,
                        publicToken: params.publicToken,
                        sharedResourceId: params.sharedResourceId,
                    },
                    params.publicNoteId?.trim()
                        ? { skipJwtCheck: true }
                        : this.getPublicTokenReadCallOptions(
                              params.publicToken,
                          ),
                )
            return entities.map((entity) =>
                this.normalizeContentEntityForClient(entity),
            )
        }

        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return []
        }
        // Stored HTML, full text and transcripts live in private object
        // storage; only the get-content-entities function loads them.
        if (params.includeHtml === true || params.includeTranscript === true) {
            const entities =
                await this.deps.services.cloudFunctions.callFunction(
                    'get-content-entities',
                    {
                        contentIds: params.contentIds,
                        includeHtml: params.includeHtml,
                        includeTranscript: params.includeTranscript,
                    },
                    { captureError: true },
                )
            return entities.map((entity) =>
                this.normalizeContentEntityForClient(entity),
            )
        }
        const entities =
            await this.deps.storage.pageInteractions.getContentEntitiesByIds(
                params.contentIds,
                {
                    user_id: userId,
                    includeSelectors: params.includeSelectors,
                },
            )
        return entities.map((entity) =>
            this.normalizeContentEntityForClient(entity),
        )
    }

    async getCurrentUserLibraryEntryIdForContentId(params: {
        contentEntityId: string
    }): Promise<string | null> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return null
        }

        return this.deps.storage.pageInteractions.getUserLibraryEntryIdForContentId(
            {
                userId,
                contentEntityId: params.contentEntityId,
            },
        )
    }

    async getCurrentUserContentIdForLibraryEntryId(params: {
        libraryEntryId: string
    }): Promise<string | null> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return null
        }

        return this.deps.storage.pageInteractions.getUserContentIdForLibraryEntryId(
            {
                userId,
                libraryEntryId: params.libraryEntryId,
            },
        )
    }

    async getContentProcessingTranscriptionProgress(params: { jobId: string }) {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return null
        }

        return this.deps.storage.pageInteractions.getContentProcessingTranscriptionProgress(
            { requestId: params.jobId },
        )
    }

    async getActiveContentProcessingJobIdForContentEntity(params: {
        contentEntityId: string
        createdAfter: string
    }) {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return null
        }

        return this.deps.storage.pageInteractions.getActiveContentProcessingRequestIdForContentEntity(
            { ...params, userId },
        )
    }

    async getContentProcessingJobStatus(params: { jobId: string }) {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return null
        }

        const data =
            await this.deps.storage.pageInteractions.getContentProcessingWaitStatus(
                {
                    requestId: params.jobId,
                },
            )
        if (!data) {
            return null
        }
        // Read once the save has finished, when every stage has reported.
        const aiConnectionUnavailable =
            data.overall_status === 'completed' ||
            data.overall_status === 'failed'
                ? await this.deps.storage.pageInteractions.getContentProcessingAiConnectionUnavailable(
                      { requestId: params.jobId, userId },
                  )
                : []

        return {
            jobId: data.request_id,
            currentStage: data.current_stage,
            overallStatus: data.overall_status as
                | 'queued'
                | 'running'
                | 'completed'
                | 'failed',
            fetchStatus: data.fetch_status as
                | 'pending'
                | 'running'
                | 'completed'
                | 'failed'
                | 'skipped',
            enrichmentStatus: data.enrichment_status as
                | 'pending'
                | 'running'
                | 'completed'
                | 'failed'
                | 'skipped',
            indexingStatus: data.indexing_status as
                | 'pending'
                | 'running'
                | 'completed'
                | 'failed'
                | 'skipped',
            autoTaggingStatus: data.auto_tagging_status as
                | 'pending'
                | 'running'
                | 'completed'
                | 'failed'
                | 'skipped',
            ...(data.content_entity_id
                ? { contentEntityId: data.content_entity_id }
                : {}),
            ...(data.last_error_message
                ? {
                      error: data.last_error_message,
                  }
                : {}),
            ...(aiConnectionUnavailable.length > 0
                ? { aiConnectionUnavailable }
                : {}),
        }
    }

    async getPreferredSummaryChunkContext(params: { contentEntityId: string }) {
        return this.withRpcReadSignal((signal) =>
            this.deps.storage.pageInteractions.getPreferredSummaryChunkContext({
                ...params,
                signal,
            }),
        )
    }

    async listFailedUrlInboxEntries(): Promise<FailedUrlInboxEntry[]> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        return this.deps.storage.pageInteractions.listFailedUrlInboxEntries(
            userId,
        )
    }

    async upsertFailedUrlInboxEntry(params: {
        url: string
        normalized_url: string
        content_type: FailedUrlInboxEntry['content_type']
        source: FailedUrlInboxEntry['source']
        failure_code?: string
        failure_message: string
        expectedUserId?: string
    }): Promise<FailedUrlInboxEntry> {
        const { expectedUserId, ...entry } = params
        const userId = await this.requireCurrentUserId(expectedUserId)

        return this.deps.storage.pageInteractions.upsertFailedUrlInboxEntry({
            ...entry,
            userId,
        })
    }

    async deleteFailedUrlInboxEntry(params: { id: string }): Promise<void> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        for (let attempt = 0; ; attempt += 1) {
            try {
                await this.deps.storage.pageInteractions.deleteFailedUrlInboxEntry(
                    { ...params, userId },
                )
                return
            } catch (error) {
                if (attempt >= 2 || !isFetchTransportError(error)) {
                    throw error
                }
                await sleep(500 * 2 ** attempt)
            }
        }
    }

    async deleteFailedUrlInboxEntryByNormalizedUrl(params: {
        normalizedUrl: string
        expectedUserId?: string
    }): Promise<void> {
        const userId = await this.requireCurrentUserId(params.expectedUserId)

        await this.deps.storage.pageInteractions.deleteFailedUrlInboxEntryByNormalizedUrl(
            {
                normalizedUrl: params.normalizedUrl,
                userId,
            },
        )
    }

    async retryFailedUrlInboxEntry(params: {
        id: string
    }): Promise<ContentEntity> {
        const result = await this.deps.services.cloudFunctions.callFunction(
            'save-content-entity',
            {
                action: 'retryFailedSaveContentProcessingRequest',
                processingRequestId: params.id,
            },
        )
        const entity = normalizeSaveContentOutputForClient(result)
        this.events.emitDetached({
            type: result.isNew ? 'entityCreated' : 'entityUpdated',
            entity,
        })
        return entity
    }

    async saveAnnotationWithRelationships(params: {
        annotationId: string
        annotationMetadata: Record<string, unknown>
        relatedContentIds?: string[]
        sourceContentExternalId?: string
        unsavedReferences?: SaveContentUnsavedReference[]
        publicToken?: string
        sharedResourceId?: string
        tag_ids: string[]
        isUpdate: boolean
        waitForPersistence?: boolean
    }): Promise<SaveContentOutput | SaveContentReceiptOutput | void> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            throw new Error('User ID is required')
        }

        const shouldUseReceiptMode =
            !params.waitForPersistence &&
            Boolean(params.unsavedReferences?.length)
        const basePayload = {
            publicToken: params.publicToken,
            sharedResourceId: params.sharedResourceId,
            data: {
                id: params.annotationId,
                type: 'annotation',
                ...params.annotationMetadata,
                tag_ids: params.tag_ids,
            },
            relatedContentIds: params.relatedContentIds,
            ...(params.unsavedReferences?.length
                ? { unsavedReferences: params.unsavedReferences }
                : {}),
            sourceContentExternalId: params.sourceContentExternalId,
        } satisfies SaveContentInput

        try {
            if (shouldUseReceiptMode) {
                return await this.deps.services.cloudFunctions.callFunction(
                    'save-content-entity',
                    {
                        ...basePayload,
                        responseMode: 'receipt',
                    },
                )
            }
            const result = await this.deps.services.cloudFunctions.callFunction(
                'save-content-entity',
                basePayload,
            )
            return result
        } catch (error) {
            await this.enqueueFailedSaveRequest({
                payload: basePayload,
                source: 'direct-save',
                errorCode: getSaveErrorCode(error),
            })
            throw error
        }
    }

    async setAnnotationPrivate(params: {
        annotationId: string
        isPrivate: boolean
    }): Promise<void> {
        await this.requireCurrentUserId()
        await this.deps.services.cloudFunctions.callFunction(
            'set-annotation-private',
            params,
        )
    }

    async getSelectorsByEntityIds(params: {
        entityIds: string[]
    }): Promise<Record<string, Record<string, SelectorEntity>>> {
        const userId = (await this.deps.services.auth.getCurrentUser())?.uid
        if (!userId) {
            return {}
        }
        return this.deps.storage.pageInteractions.getSelectorsByEntityIds(
            params.entityIds,
            userId,
        )
    }

    async getGlobalSelectorsForExternalId(params: {
        externalId: string
    }): Promise<SelectorEntity[]> {
        const userId = await this.requireCurrentUserId()
        return this.deps.storage.pageInteractions.getGlobalSelectorsForExternalId(
            params.externalId,
            userId,
        )
    }
}
