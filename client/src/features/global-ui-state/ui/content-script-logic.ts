import { Effect, Fiber, Result } from 'effect'
import { runTask } from '@app/common/features/core/logic/logic-task'
import { LatestRequest } from '@/features/core/logic/latest-request'
import { getUIFrontendRuntime } from '@/ui-scripts/frontend-app-runtime'
import type { ContentScriptRemoteInterface } from '@/content-script/types'
import type { HighlightUserBubbleContext } from '@/features/annotations/ui/highlight-user-bubbles'
import type { ContentScriptEvent } from '@/content-script/events'
import {
    BaseGlobalUILogic,
    getBaseGlobalUIInitialState,
    type CachedContentEntity,
    getUnsavedContentEntitySaveData,
} from './base-logic'
import type {
    ContentScriptGlobalUIState,
    ContentScriptPlugins,
    Dependencies,
    Props,
} from './content-script-logic-types'
export type {
    ContentScriptGlobalUIState,
    ContentScriptPlugins,
    Dependencies,
    Props,
} from './content-script-logic-types'
import { type TaskState } from '@app/common/features/core/logic/logic'
import {
    ContentReferences,
    ContentEntity,
    ContentType,
    PageEntity,
    SelectorEntity,
    TweetContentEntity,
    YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import type {
    SaveContentReceiptOutput,
    SaveContentResponseMode,
    SaveContentUnsavedReference,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { emitErrorToContentScript } from '@/content-script/events'
import { normalizeCurrentPageTitle } from '@/utils/current-page-title'
import {
    getTweetIdFromUrl,
    getTwitterHandleFromUrl,
} from '@/features/twitter/utils.ts/extract-twitter-metadata'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import {
    detectContentType,
    getContentIdForUrl,
    getContentEntityUrl,
} from '@/utils/page-interactions'
import {
    isSharedContentType,
    mapImageContentIdDeterministic,
} from '@app/common/features/page-interactions/id-policy'
import { base64ToDataUrl } from '@app/common/utils/blob-utils'
import type { UIThemeTarget } from '@/utils/ui-theme-bootstrap'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'
import type { RemoteClient } from '@/features/web-extension-rpc'
import { resolveOnboardingSubstepIdForAction } from '@/features/onboarding/logic-plugin/registry'
import { savePdfUrlToLibrary } from '@/utils/save-pdf-url'
import { isInsideEditor } from '@/features/keyboard-shortcuts/utils/editor-detection'
import { generateDeterministicCurrentPageIds } from './current-page-id'
import { canReadSharedPageNotes, type PageNoteLoad } from './page-note-load'
import {
    classifyCurrentWebPage,
    formatSavePageErrorMessage,
    getImageFileName,
    resolveViewerRouteTargetEntity,
    SAVE_CURRENT_PAGE_TIMEOUT_ERROR_PREFIX,
    SAVE_ENTITLEMENTS_REFRESH_DELAY_MS,
    YOUTUBE_SAVE_CURRENT_PAGE_RECOVERY_INTERVAL_MS,
    YOUTUBE_SAVE_CURRENT_PAGE_RECOVERY_TIMEOUT_MS,
    YOUTUBE_SAVE_CURRENT_PAGE_TIMEOUT_MS,
    resolveCurrentPageUrl,
} from './content-script-save-helpers'
import type { MobilePageHelperContentScriptInterface } from '@/features/in-page-ui/page-helper/types'

const tryAsync = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
    Effect.tryPromise({ try: run, catch: (error) => error })

export class ContentScriptGlobalUILogic extends BaseGlobalUILogic<
    Dependencies,
    ContentScriptGlobalUIState,
    ContentScriptEvent,
    ContentScriptRemoteInterface,
    ContentScriptPlugins,
    Props
> {
    protected getHighlightUserBubbleContext(): HighlightUserBubbleContext {
        return {
            app: getUIFrontendRuntime(this.deps).app,
            services: this.deps.services,
            bgModules: this.deps.bgModules,
            events: this.events,
            globalLogic: this,
            globalState: this.state,
            uiCapabilities: this.deps.uiCapabilities,
        }
    }

    private pageKey?: string
    private pageRequests!: LatestRequest
    private pageSignal = this.signal
    private unsubscribeURLChangeListener: (() => void) | null = null
    private unsubscribeSaveCurrentPageListener: (() => void) | null = null
    private saveEntitlementsRefreshTimeout: ReturnType<
        typeof setTimeout
    > | null = null

    private applySavedCurrentPageEntity(
        currentContentEntity: CachedContentEntity,
        savedEntity: ContentEntity,
        initialPersonalNoteCount?: number,
    ): void {
        const nextContentEntities = {
            ...this.state.contentEntities,
        }
        const currentTitle =
            typeof (currentContentEntity as { title?: string | null }).title ===
            'string'
                ? normalizeCurrentPageTitle(
                      (currentContentEntity as { title?: string | null }).title,
                  )
                : undefined
        const savedTitle =
            typeof (savedEntity as { title?: string | null }).title === 'string'
                ? normalizeCurrentPageTitle(
                      (savedEntity as { title?: string | null }).title,
                  )
                : undefined

        if (currentContentEntity.id !== savedEntity.id) {
            delete nextContentEntities[currentContentEntity.id]
        }

        nextContentEntities[savedEntity.id] = {
            ...savedEntity,
            ...(savedTitle?.length ? { title: savedTitle } : {}),
            ...(savedTitle?.length
                ? {}
                : currentTitle?.length
                  ? { title: currentTitle }
                  : {}),
            unsaved: false,
        }

        this.setState({
            contentEntities: nextContentEntities,
            currentContentEntity: savedEntity.id,
            initialPersonalNoteCount,
        })
    }

    private getPendingSearchEntryUrl(entity: ContentEntity): string {
        return (
            entity.url ??
            getContentEntityUrl(entity, this.deps.services.runtimeConfig) ??
            this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
            window.location.href
        )
    }

    private resolveCurrentPageUrl(
        currentContentEntity: CachedContentEntity,
    ): string {
        return resolveCurrentPageUrl({
            entityUrl:
                currentContentEntity.url ??
                getContentEntityUrl(
                    currentContentEntity,
                    this.deps.services.runtimeConfig,
                ) ??
                '',
            sourceUrlOverride:
                this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride(),
            windowUrl: window.location.href,
        })
    }

    private setPendingSearchEntryForEntity(
        entity: ContentEntity,
        loadState: TaskState,
        errorMessage?: string,
    ): void {
        this.setPendingSearchEntry(entity.id, {
            url: this.getPendingSearchEntryUrl(entity),
            loadState,
            ...(errorMessage != null ? { errorMessage } : {}),
        })
    }
    private async buildCurrentPageSaveRequest(params: {
        currentContentEntity: CachedContentEntity
    }): Promise<{
        data: Partial<ContentEntity> & { url: string }
        skipFetchHydration?: boolean
    }> {
        const currentUrl =
            this.resolveCurrentPageUrl(params.currentContentEntity) ||
            window.location.href
        const externalId =
            (params.currentContentEntity.url != null &&
            params.currentContentEntity.url !== currentUrl
                ? undefined
                : params.currentContentEntity.external_id) ??
            getContentIdForUrl(currentUrl)

        if (
            params.currentContentEntity.type === 'youtube' ||
            params.currentContentEntity.type === 'youtubeShorts'
        ) {
            const pageMetadata =
                await this.deps.services.contentExtraction.getPageMetadata()
            const currentYoutubeEntity =
                params.currentContentEntity as YoutubeContentEntity

            return {
                data: {
                    ...currentYoutubeEntity,
                    title: pageMetadata.title || currentYoutubeEntity.title,
                    description:
                        pageMetadata.description ??
                        currentYoutubeEntity.description,
                    published_at:
                        pageMetadata.published_at ??
                        currentYoutubeEntity.published_at,
                    external_id: externalId,
                    url: currentUrl,
                },
            }
        }

        if (
            params.currentContentEntity.type !== 'web' &&
            params.currentContentEntity.type !== 'substack' &&
            params.currentContentEntity.type !== 'claude'
        ) {
            return {
                data: {
                    ...params.currentContentEntity,
                    external_id: externalId,
                    url: currentUrl,
                },
            }
        }

        const pageMetadata =
            await this.deps.services.contentExtraction.getPageEntityData()
        const { cleanedHtml } =
            this.deps.services.contentExtraction.getCurrentPageContent()
        const html = cleanedHtml.trim()
        const { full_text: _ignoredFullText, ...currentWebEntity } =
            params.currentContentEntity
        const pageLikeContentType =
            pageMetadata.type === 'substack'
                ? 'substack'
                : currentWebEntity.type
        const publicWebDetection =
            pageLikeContentType === 'web' &&
            (currentWebEntity as Partial<PageEntity>).public_web_scope == null
                ? classifyCurrentWebPage({
                      pageUrl: currentUrl,
                      html,
                  })
                : null

        const mergedWebEntity =
            currentWebEntity.unsaved === true
                ? {
                      ...currentWebEntity,
                      ...pageMetadata,
                      id: currentWebEntity.id,
                      ...(currentWebEntity.user_id !== undefined
                          ? { user_id: currentWebEntity.user_id }
                          : {}),
                      ...(currentWebEntity.tag_ids !== undefined
                          ? { tag_ids: currentWebEntity.tag_ids }
                          : {}),
                      title:
                          normalizeCurrentPageTitle(pageMetadata.title) ||
                          currentWebEntity.title,
                  }
                : {
                      ...pageMetadata,
                      ...currentWebEntity,
                  }

        return {
            data: {
                ...mergedWebEntity,
                external_id: externalId,
                url: currentUrl,
                type: pageLikeContentType,
                ...(publicWebDetection
                    ? {
                          public_web_scope: publicWebDetection.scope,
                          public_web_detection_evidence:
                              publicWebDetection.evidence,
                      }
                    : {}),
                ...(html.length > 0 && { html }),
            },
            ...(html.length > 0 && {
                skipFetchHydration: true,
            }),
        }
    }

    private async runCurrentPageSave(params: {
        awaitResult: boolean
        blockTab: boolean
        responseMode: SaveContentResponseMode
    }): Promise<ContentEntity | undefined> {
        const currentContentEntity = this.resolveCurrentContentEntity()
        if (!currentContentEntity) {
            throw new Error('No current page data found')
        }
        if (currentContentEntity.unsaved === true) {
            const isAllowed = this.isActionAllowed({
                showPricingModal: true,
            })
            if (!isAllowed) {
                return
            }
        }

        const onboardingSubstepId = resolveOnboardingSubstepIdForAction({
            action: 'save-page',
            url:
                this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
                window.location.href,
        })
        if (onboardingSubstepId) {
            this.events.emitDetached({
                type: 'onboarding_completeSubsteps',
                substepIds: [onboardingSubstepId],
            })
        }

        this.setPendingSearchEntryForEntity(currentContentEntity, 'running')

        const saveProcess = async (): Promise<
            ContentEntity | SaveContentReceiptOutput
        > => {
            if (
                currentContentEntity.type === 'pdf' &&
                currentContentEntity.unsaved === true
            ) {
                const sourceUrl =
                    this.resolveCurrentPageUrl(currentContentEntity) ||
                    currentContentEntity.url
                if (!sourceUrl) {
                    throw new Error('PDF URL is required to save this document')
                }

                return savePdfUrlToLibrary({
                    url: sourceUrl,
                    pageInteractions: this.deps.bgModules.pageInteractions,
                })
            }

            const request = await this.buildCurrentPageSaveRequest({
                currentContentEntity,
            })

            if (params.responseMode === 'content') {
                return this.deps.bgModules.pageInteractions.createPageFromData(
                    request,
                )
            }

            return this.deps.bgModules.pageInteractions.saveContentEntity({
                ...request,
                data: getUnsavedContentEntitySaveData({
                    ...currentContentEntity,
                    ...request.data,
                    normalized_url: normalizeUrl(request.data.url),
                } as ContentEntity),
                responseMode: 'receipt',
            })
        }

        const handleSuccess = async ({
            savedEntity,
        }: {
            savedEntity: ContentEntity
        }) => {
            if (savedEntity.id !== currentContentEntity.id) {
                this.removePendingSearchEntry(currentContentEntity.id)
            }
            this.setPendingSearchEntryForEntity(savedEntity, 'success')
            if (this.state.currentContentEntity === currentContentEntity.id) {
                this.applySavedCurrentPageEntity(
                    currentContentEntity,
                    savedEntity,
                )
            }

            this.scheduleEntitlementsRefreshAfterSave()
        }

        const handleFailure = (error: unknown) => {
            this.removePendingSearchEntry(currentContentEntity.id)

            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'cs-save-current-page-failed',
                    errorClass: 'red',
                },
            })

            if (this.checkExtensionValidity()) {
                return
            }

            emitErrorToContentScript({
                logger: this.deps.services.logger,
                events: this.events,
                message: formatSavePageErrorMessage(error),
                errorCategory: 'red',
            })
        }

        const execute = () =>
            this.runContentEntitySaveProcess({
                sourceEntity: currentContentEntity,
                optimisticEntity: {
                    ...currentContentEntity,
                    unsaved: false,
                } as ContentEntity,
                rollbackEntity: currentContentEntity,
                saveOperation: saveProcess,
                onSuccess: handleSuccess,
                onFailure: ({ error }) => handleFailure(error),
            })

        if (!params.awaitResult) {
            void execute().catch(() => undefined)
            return
        }

        if (params.blockTab) {
            return this.withTabBlocking(execute)
        }

        return execute()
    }
    protected getThemeApplicationTarget(): UIThemeTarget {
        return this.state.shadowRoot ?? null
    }

    protected override shouldSubscribeToContentChanges(): boolean {
        return (
            this.state.isSidebarOpen === true ||
            this.fullScreenOverlayStore.getSnapshot() != null
        )
    }

    private clearEntitlementsRefreshAfterSave(): void {
        if (this.saveEntitlementsRefreshTimeout == null) {
            return
        }

        clearTimeout(this.saveEntitlementsRefreshTimeout)
        this.saveEntitlementsRefreshTimeout = null
    }

    private scheduleEntitlementsRefreshAfterSave(): void {
        this.clearEntitlementsRefreshAfterSave()
        this.saveEntitlementsRefreshTimeout = setTimeout(() => {
            this.saveEntitlementsRefreshTimeout = null
            void this.refreshEntitlementsOnce().catch((error) => {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'cs-refresh-entitlements-after-save-failed',
                        errorClass: 'yellow',
                    },
                })
                if (this.signal.aborted) return
                emitErrorToContentScript({
                    events: this.events,
                    logger: this.deps.services.logger,
                    message:
                        'Could not refresh credit information after saving.',
                })
            })
        }, SAVE_ENTITLEMENTS_REFRESH_DELAY_MS)
    }

    constructor(deps: Dependencies & { initialInputs: Props }) {
        const baseState = getBaseGlobalUIInitialState(deps.initialInputs)
        super({
            deps,
            initialState: {
                ...baseState,
                csLoadState: 'pristine',
                tabId: null,
                tabLoadState: 'pristine',
                refreshState: 'pristine',
                refreshError: null,
                pageReadyForStorageOps: false,
                shadowRoot: undefined,
                extensionInvalidated: false,
            },
        })
        if (deps.pageHelperMode) {
            // The page has no entitlements: saves that cost credits are
            // checked where they are served.
            this.isActionAllowed = () => true
        }
    }

    isPageReadyForStorageOps(): boolean {
        return this.state.pageReadyForStorageOps === true
    }

    private updatePageReadyForStorageOps(
        isReady: boolean,
        updates: Partial<ContentScriptGlobalUIState> = {},
    ): void {
        const didChange = this.state.pageReadyForStorageOps !== isReady
        this.setState({
            ...updates,
            pageReadyForStorageOps: isReady,
        })

        if (didChange) {
            this.plugins.settings.refreshShortcutBindings()
        }
    }

    private initialPageInfoLoadSkipped = false

    setInitialPageInfoLoadSkipped(skipPageInfoLoad: boolean): void {
        this.initialPageInfoLoadSkipped = skipPageInfoLoad
    }

    private initialDocumentTitle?: string

    setDocumentTitle(documentTitle: string): void {
        this.initialDocumentTitle = documentTitle
    }

    protected async onInitialize(): Promise<void> {
        if (this.deps.pageHelperMode) {
            this.initializePageHelper()
            return
        }
        this.pageKey = undefined
        this.pageRequests = new LatestRequest(this.signal)
        this.setupContentChangesVisibilityListeners()
        await this.executeTask('refresh', () =>
            Effect.gen({ self: this }, function* () {
                yield* Effect.tryPromise({
                    try: () => this.refreshGlobalState(),
                    catch: (error) => error,
                })
                if (this.signal.aborted || this.initialPageInfoLoadSkipped)
                    return
                this.setupURLChangeListener()
                this.setupSaveCurrentPageListener()
                const page = this.beginPageLoad()
                if (page)
                    yield* this.loadCurrentPageEffect(
                        this.initialDocumentTitle,
                        page,
                    )
            }).pipe(
                Effect.tapError((error) =>
                    Effect.sync(() => {
                        this.updatePageReadyForStorageOps(false, {
                            csLoadState: 'error',
                            csLoadError:
                                error instanceof Error
                                    ? error.message
                                    : String(error),
                        })
                        this.deps.bgModules.errorHandling.events.emitDetached({
                            type: 'captureError',
                            error,
                            options: {
                                context: 'cs-initialize-failed',
                                errorClass: 'yellow',
                            },
                        })
                    }),
                ),
            ),
        )
    }

    private setupContentChangesVisibilityListeners(): void {
        let lastIsSidebarOpen = Boolean(this.state.isSidebarOpen)
        this.registerCleanup(
            this.subscribe(() => {
                const nextIsSidebarOpen = Boolean(this.state.isSidebarOpen)
                if (nextIsSidebarOpen === lastIsSidebarOpen) {
                    return
                }
                lastIsSidebarOpen = nextIsSidebarOpen
                if (!this.signal.aborted) {
                    this.refreshContentChangesSubscription()
                }
            }),
        )
        this.registerCleanup(
            this.fullScreenOverlayStore.subscribe(() => {
                if (!this.signal.aborted) {
                    this.refreshContentChangesSubscription()
                }
            }),
        )
    }

    /**
     * The global and page state come from the sidebar view, so the loads
     * count as done. A new URL drops this page's state until the sidebar
     * view pushes the next page's.
     */
    private initializePageHelper(): void {
        this.setState({ loadState: 'success', csLoadState: 'success' })
        this.listen(this.events, (event) => {
            if (event.type === 'page_urlChanged') {
                this.resetPageStateForNavigation()
            }
        })
    }

    /**
     * The id of an image the page uploads, such as a video screenshot. The
     * mobile page helper's sidebar view accepts only image ids it handed
     * out; elsewhere the id follows the image bytes.
     */
    async generateImageContentId(bytesBase64: string): Promise<string> {
        if (this.deps.pageHelperMode) {
            return this.generateContentId('image')
        }
        return mapImageContentIdDeterministic({ bytesBase64 })
    }

    /** What the mobile page helper serves the sidebar view. */
    readonly pageHelperContentScript: MobilePageHelperContentScriptInterface = {
        getCurrentPageData: () =>
            this.deps.services.contentExtraction.getPageEntityData(),
        extractPageContent: async () =>
            this.deps.services.contentExtraction.getCurrentPageContent(),
        getCurrentPageSaveRequest: async () => {
            const currentContentEntity = this.resolveCurrentContentEntity()
            if (!currentContentEntity) {
                throw new Error('The page has no current content entity')
            }
            return this.buildCurrentPageSaveRequest({
                currentContentEntity,
            })
        },
        anchorAndScrollToSelector: ({ contentId }) =>
            this.plugins.highlightAnchoring.anchorAndScrollToSelector(
                contentId,
            ),
    }

    private loadCurrentPage(documentTitle?: string): Promise<void> {
        const page = this.beginPageLoad()
        if (!page) return Promise.resolve()
        // A navigation starts the next page's request, which interrupts this one.
        return runTask({
            name: 'loadCurrentPage',
            signal: page.signal,
            deps: this.deps,
            task: () => this.loadCurrentPageEffect(documentTitle, page),
        }).then(() => undefined)
    }

    private beginPageLoad() {
        const url =
            this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
            window.location.href
        const key = normalizeUrl(url)
        if (key === this.pageKey) return null
        this.resetPageStateForNavigation(this.pageKey === undefined)
        this.pageKey = key
        const signal = this.pageRequests.start()
        this.pageSignal = signal
        return { url, signal }
    }

    private loadCurrentPageEffect(
        documentTitle: string | undefined,
        { url, signal }: { url: string; signal: AbortSignal },
    ): Effect.Effect<void, never> {
        return Effect.gen({ self: this }, function* () {
            yield* this.loadPageInfoEffect(documentTitle, url, signal).pipe(
                Effect.catch((error) =>
                    Effect.sync(() => {
                        if (signal.aborted) return
                        const message =
                            error instanceof Error
                                ? error.message
                                : String(error)
                        this.updatePageReadyForStorageOps(false, {
                            csLoadState: 'error',
                            csLoadError: message,
                        })
                        this.deps.bgModules.errorHandling.events.emitDetached({
                            type: 'captureError',
                            error,
                            options: {
                                context: 'cs-load-page-info-failed',
                                errorClass: 'yellow',
                            },
                        })
                    }),
                ),
            )
        })
    }

    protected async onCleanup() {
        await super.onCleanup()
        this.clearEntitlementsRefreshAfterSave()
        this.unsubscribeURLChangeListener?.()
        this.unsubscribeURLChangeListener = null
        this.unsubscribeSaveCurrentPageListener?.()
        this.unsubscribeSaveCurrentPageListener = null
    }

    private resetPageStateForNavigation(initial = false): void {
        if (!initial) {
            const selection = window.getSelection()
            if (selection?.rangeCount && !isInsideEditor(null, document)) {
                selection.removeAllRanges()
            }
            this.plugins.highlightAnchoring.clearRenderedHighlights()
            if (this.state.currentContentEntity) {
                this.removePendingSearchEntry(this.state.currentContentEntity)
            }
        }
        this.updatePageReadyForStorageOps(false, {
            csLoadState: this.deps.pageHelperMode ? 'success' : 'running',
            csLoadError: undefined,
            initialPersonalNoteCount: undefined,
            referencesByContentEntityId: {},
            currentContentEntity: undefined,
            contentEntities: {},
            notesLoadStateByContentEntityId: {},
        })
    }

    private setupURLChangeListener() {
        if (this.unsubscribeURLChangeListener) {
            return
        }

        this.unsubscribeURLChangeListener = this.events.listen((e) => {
            if (e.type === 'page_urlChanged') {
                // A tab notification can reach the old document during a full navigation.
                if (normalizeUrl(e.url) !== normalizeUrl(window.location.href))
                    return
                return this.loadCurrentPage(document.title)
            }
        })
    }

    /** Resolves once the page's state loaded or failed to load. */
    private waitForPageLoad(): Promise<void> {
        const { signal } = this
        const isSettled = () =>
            signal.aborted ||
            this.state.csLoadState === 'success' ||
            this.state.csLoadState === 'error'
        return new Promise((resolve) => {
            if (isSettled()) {
                resolve()
                return
            }
            const settle = () => {
                if (!isSettled()) {
                    return
                }
                unsubscribe()
                signal.removeEventListener('abort', settle)
                resolve()
            }
            const unsubscribe = this.subscribe(settle)
            signal.addEventListener('abort', settle)
        })
    }

    private setupSaveCurrentPageListener() {
        if (this.unsubscribeSaveCurrentPageListener) {
            return
        }

        this.unsubscribeSaveCurrentPageListener = this.events.listen((e) => {
            if (e.type !== 'saveCurrentPage') {
                return
            }

            return this.saveCurrentPage()
        })
    }

    remoteInterface: ContentScriptRemoteInterface = {
        events: this.events,
        auth: {
            setCurrentUserEntitlements: async (entitlements) => {
                this.setUserEntitlementsState(entitlements)
            },
        },
        lifecycle: {
            unload: async (message) => {
                let nextState: Partial<ContentScriptGlobalUIState> = {}
                if (message.newVersion) {
                    nextState.newVersion = message.newVersion
                }
                this.setState({ extensionInvalidated: true })
                this.setState(nextState)
                if (message.canReinject) {
                    this.currentInputs.unmountContentScript()
                }
                return { status: 'unloaded' }
            },
            checkLoaded: async () => ({ status: 'loaded' }),
        },
        contentExtraction: {
            getCurrentPageData: async () => {
                const currentContentEntity = this.resolveCurrentContentEntity()
                if (currentContentEntity) {
                    return currentContentEntity as PageEntity
                }
                return this.deps.services.contentExtraction.getPageEntityData()
            },
            extractPageContent: async () =>
                this.deps.services.contentExtraction.getCurrentPageContent(),
        },
        navigation: {
            handleUrlChanged: async ({ url }) => {
                this.events.emitDetached({ type: 'page_urlChanged', url })
            },
        },
        ui: {
            anchorAndScrollToSelector: async ({ contentId }) => {
                await this.plugins.highlightAnchoring
                    .anchorAndScrollToSelector(contentId)
                    .catch(() => {})
            },
            openSidebar: async ({
                tab,
                forceOpen,
                showPlaceholder,
                threadId,
                messageId,
            }) => {
                // The sidebar ignores events until the page's state loaded.
                await this.waitForPageLoad()
                if (this.signal.aborted) {
                    return
                }
                this.events.emitDetached({
                    type: 'sidebarOpen',
                    tab: tab || 'search',
                    forceOpen,
                    showPlaceholder,
                    threadId,
                    messageId,
                })
            },
            toggleSidebar: async ({
                tab,
                forceOpen,
                showPlaceholder,
                threadId,
                messageId,
            }) => {
                if (this.state.isSidebarOpen) {
                    this.events.emitDetached({
                        type: 'sidebarClose',
                    })
                    return
                }

                this.events.emitDetached({
                    type: 'sidebarOpen',
                    tab: tab || 'search',
                    forceOpen,
                    showPlaceholder,
                    threadId,
                    messageId,
                })
            },
        },
        notes: {
            getNotesLoadState: async ({ contentId }) => {
                return (
                    this.state.notesLoadStateByContentEntityId[contentId] ??
                    'pristine'
                )
            },
            loadThreadMessageSelectors: async ({ threadId }) => {
                return
            },
        },
        contextMenu: {
            addHighlight: async () => {
                this.events.emitDetached({ type: 'contextMenuAddHighlight' })
            },
            addNote: async () => {
                this.events.emitDetached({ type: 'contextMenuAddNote' })
            },
            askAI: async () => {
                this.events.emitDetached({ type: 'contextMenuAskAI' })
            },
            saveImage: async ({ imageUrl }) => {
                const onboardingSubstepId = resolveOnboardingSubstepIdForAction(
                    {
                        action: 'save-image',
                        url:
                            this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
                            window.location.href,
                    },
                )
                if (onboardingSubstepId) {
                    this.events.emitDetached({
                        type: 'onboarding_completeSubsteps',
                        substepIds: [onboardingSubstepId],
                    })
                }
                const shouldUseSidebarInsertFlow =
                    this.state.isSidebarOpen === true

                if (shouldUseSidebarInsertFlow) {
                    this.events.emitDetached({
                        type: 'sidebarOpen',
                        tab: 'search',
                        queryMode: 'search',
                    })
                } else {
                    this.showSaveNotification({
                        type: 'image',
                        status: 'saving',
                    })
                }

                let pendingUploadTempId: string | null = null
                let pendingUploadImageId: string | null = null
                let pendingUploadCreatedAt: number | null = null
                let hasEmittedPendingSidebarUpload = false
                try {
                    const imageId = await this.generateContentId('image')
                    pendingUploadImageId = imageId
                    pendingUploadCreatedAt = Date.now()

                    if (shouldUseSidebarInsertFlow) {
                        pendingUploadTempId = `pending-image-upload:${imageId}`
                    }

                    const base64String = await this.fetchImageAsBase64(imageUrl)
                    const fileName = getImageFileName({
                        imageUrl,
                        imageBase64: base64String,
                    })
                    const createdAt = pendingUploadCreatedAt

                    if (
                        shouldUseSidebarInsertFlow &&
                        pendingUploadTempId != null
                    ) {
                        this.events.emitDetached({
                            type: 'dashboardImageUploadStarted',
                            tempId: pendingUploadTempId,
                            contentEntityId: imageId,
                            previewUrl: base64String,
                            fileName,
                            createdAt: createdAt ?? Date.now(),
                            progress: 0,
                        })
                        hasEmittedPendingSidebarUpload = true
                    }

                    await this.uploadImage({
                        imageId,
                        base64String,
                        description: fileName,
                        originalUrl: imageUrl,
                        sourceUrl:
                            this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
                            window.location.href,
                        sourceTitle: document.title,
                        progressEventId: pendingUploadTempId ?? undefined,
                    })

                    if (!shouldUseSidebarInsertFlow) {
                        this.showSaveNotification({
                            type: 'image',
                            status: 'success',
                        })
                    } else if (pendingUploadTempId != null) {
                        this.events.emitDetached({
                            type: 'dashboardImageUploadCompleted',
                            tempId: pendingUploadTempId,
                        })
                    }
                } catch (error) {
                    const errorMessage =
                        error instanceof Error ? error.message : String(error)
                    if (
                        shouldUseSidebarInsertFlow &&
                        pendingUploadTempId != null
                    ) {
                        if (
                            !hasEmittedPendingSidebarUpload &&
                            pendingUploadImageId != null &&
                            pendingUploadCreatedAt != null
                        ) {
                            this.events.emitDetached({
                                type: 'dashboardImageUploadStarted',
                                tempId: pendingUploadTempId,
                                contentEntityId: pendingUploadImageId,
                                previewUrl: imageUrl,
                                fileName: getImageFileName({
                                    imageUrl,
                                    imageBase64: '',
                                }),
                                createdAt: pendingUploadCreatedAt,
                                progress: 0,
                            })
                            hasEmittedPendingSidebarUpload = true
                        }
                        this.events.emitDetached({
                            type: 'dashboardImageUploadFailed',
                            tempId: pendingUploadTempId,
                            errorMessage,
                        })
                    } else {
                        this.showSaveNotification({
                            type: 'image',
                            status: 'error',
                        })
                    }
                    this.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'red',
                        message: `Error saving image: ${errorMessage}`,
                    })
                    return
                }
            },
        },
    }

    private async fetchImageAsBase64(imageUrl: string): Promise<string> {
        if (imageUrl.startsWith('data:')) {
            return imageUrl
        }

        const { bytesBase64, mimeType } =
            await this.deps.services.contentExtraction.fetchImage(imageUrl)

        return base64ToDataUrl(bytesBase64, mimeType)
    }

    private async createUnsavedSharedContentEntity(params: {
        contentType: ContentType
        url: string
        externalId: string
    }): Promise<CachedContentEntity> {
        const { contentType, url, externalId } = params
        const { contentId } = await generateDeterministicCurrentPageIds(
            this.state.user?.id,
            {
                contentType,
                externalId,
            },
        )
        const now = Date.now()

        const entity = {
            id: contentId,
            external_id: externalId,
            type: contentType,
            url,
            user_id: this.state.user?.id || '',
            tag_ids: [],
            created_at: now,
            updated_at: now,
        } as unknown as CachedContentEntity

        if (contentType === 'twitter') {
            const tweetMetadata =
                this.deps.services.twitter.getTweetMetadata(externalId)
            return {
                ...entity,
                title:
                    tweetMetadata?.title ??
                    tweetMetadata?.text ??
                    normalizeCurrentPageTitle(document.title),
                text: tweetMetadata?.text ?? '',
                author_name: tweetMetadata?.author_name ?? '',
                author_handle:
                    tweetMetadata?.author_handle ??
                    getTwitterHandleFromUrl(url) ??
                    '',
                media: [],
                ...(tweetMetadata?.author_id
                    ? { author_id: tweetMetadata.author_id }
                    : {}),
                ...(tweetMetadata?.author_profile_image_url
                    ? {
                          author_profile_image_url:
                              tweetMetadata.author_profile_image_url,
                      }
                    : {}),
                ...(tweetMetadata?.author_verified != null
                    ? { author_verified: tweetMetadata.author_verified }
                    : {}),
                ...(tweetMetadata?.author_verified_type
                    ? {
                          author_verified_type:
                              tweetMetadata.author_verified_type,
                      }
                    : {}),
                ...(tweetMetadata?.published_at != null
                    ? { published_at: tweetMetadata.published_at }
                    : {}),
            } as CachedContentEntity
        }

        if (contentType !== 'youtube') {
            return entity
        }

        return {
            ...entity,
            title: normalizeCurrentPageTitle(document.title),
            description: '',
            published_at: now,
        } as CachedContentEntity
    }

    private async hydrateUnsavedYoutubeMetadata(params: {
        contentId: ContentEntity['id']
        externalId: string
        url: string
        previousTitle?: string
    }): Promise<void> {
        try {
            const [title, pageMetadata] = await Promise.all([
                this.deps.services.globalUIBrowser.waitForYouTubeTitle(
                    params.previousTitle,
                ),
                this.deps.services.contentExtraction.getPageMetadata(),
            ])
            const currentEntity = this.state.contentEntities[params.contentId]
            if (
                this.state.currentContentEntity !== params.contentId ||
                (currentEntity?.type !== 'youtube' &&
                    currentEntity?.type !== 'youtubeShorts') ||
                currentEntity.external_id !== params.externalId ||
                currentEntity.unsaved !== true
            ) {
                return
            }

            this.setState({
                contentEntities: {
                    ...this.state.contentEntities,
                    [params.contentId]: {
                        ...currentEntity,
                        title:
                            normalizeCurrentPageTitle(title) ||
                            normalizeCurrentPageTitle(pageMetadata.title) ||
                            currentEntity.title,
                        description:
                            pageMetadata.description ??
                            currentEntity.description,
                        published_at:
                            pageMetadata.published_at ??
                            currentEntity.published_at,
                        url: pageMetadata.url || params.url,
                    } as CachedContentEntity,
                },
            })
        } catch {
            // Metadata refresh is best-effort.
        }
    }

    private async hydrateUnsavedTwitterMetadata(params: {
        contentId: ContentEntity['id']
        externalId: string
    }): Promise<void> {
        const tweetMetadata =
            await this.deps.services.twitter.waitForTweetMetadata(
                params.externalId,
            )
        if (!tweetMetadata) {
            return
        }

        const currentEntity = this.state.contentEntities[params.contentId]
        if (
            this.state.currentContentEntity !== params.contentId ||
            currentEntity?.type !== 'twitter' ||
            currentEntity.external_id !== params.externalId ||
            currentEntity.unsaved !== true
        ) {
            return
        }

        const currentTweet = currentEntity as CachedContentEntity &
            Partial<TweetContentEntity>
        this.setState({
            contentEntities: {
                ...this.state.contentEntities,
                [params.contentId]: {
                    ...currentTweet,
                    ...tweetMetadata,
                    title: tweetMetadata.title ?? tweetMetadata.text,
                    media: currentTweet.media ?? [],
                } as CachedContentEntity,
            },
        })
    }

    protected override getPageNoteLoad(
        contentId: string,
        force?: boolean,
    ): PageNoteLoad | undefined {
        if (
            contentId !== this.state.currentContentEntity ||
            this.deps.pageHelperMode
        )
            return
        const signal = this.pageSignal
        const userId = this.state.user?.id
        return {
            skipPersonal: !force && this.state.initialPersonalNoteCount === 0,
            includeShared: () =>
                canReadSharedPageNotes({
                    config: this.plugins.settings.state.settings?.featureFlags
                        .config,
                    user: this.state.user,
                    runtimeConfig: this.deps.services.runtimeConfig,
                }),
            isCurrent: () =>
                !signal.aborted &&
                userId === this.state.user?.id &&
                contentId === this.state.currentContentEntity,
            onPersonalLoaded: () => {
                this.setState({ initialPersonalNoteCount: undefined })
                this.events.emitDetached({ type: 'rerenderHighlights' })
            },
            onSharedLoaded: () =>
                this.events.emitDetached({ type: 'rerenderHighlights' }),
        }
    }

    private loadPageInfoEffect(
        _previousTitle: string | undefined,
        url: string,
        signal: AbortSignal,
    ): Effect.Effect<void, unknown> {
        const userId = this.state.user?.id
        const isCurrent = () =>
            this.state.user?.id === userId &&
            this.pageKey ===
                normalizeUrl(
                    this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
                        window.location.href,
                )
        return Effect.scoped(
            Effect.gen({ self: this }, function* () {
                const viewerTargetEntity =
                    yield* resolveViewerRouteTargetEntity(
                        url,
                        this.deps.bgModules.pageInteractions,
                    )
                if (signal.aborted || !isCurrent()) return
                if (viewerTargetEntity) {
                    const normalizedViewerEntity = {
                        ...viewerTargetEntity,
                        ...((viewerTargetEntity as { title?: string | null })
                            .title != null
                            ? {
                                  title: normalizeCurrentPageTitle(
                                      (
                                          viewerTargetEntity as {
                                              title?: string | null
                                          }
                                      ).title,
                                  ),
                              }
                            : {}),
                    }

                    this.updatePageReadyForStorageOps(true, {
                        currentContentEntity: normalizedViewerEntity.id,
                        contentEntities: {
                            ...this.state.contentEntities,
                            [normalizedViewerEntity.id]: {
                                ...normalizedViewerEntity,
                                unsaved: false,
                            },
                        },
                        csLoadState: 'success',
                    })
                    yield* tryAsync(() =>
                        this.loadNotesForContentId(normalizedViewerEntity.id),
                    )
                    return
                }
                this.deps.bgModules.pageInteractions.setBadgeText('')
                const contentType = detectContentType(url)
                if (
                    contentType === 'twitter' ||
                    contentType === 'twitterProfile'
                ) {
                    const tweetId = getTweetIdFromUrl(url)
                    const handle = getTwitterHandleFromUrl(url)
                    if (
                        !tweetId &&
                        (handle === 'home' ||
                            handle === 'notifications' ||
                            handle === 'messages' ||
                            handle === 'search' ||
                            handle === 'settings' ||
                            handle === 'explore' ||
                            !handle)
                    ) {
                        this.updatePageReadyForStorageOps(false, {
                            csLoadState: 'success',
                        })
                        return
                    }
                }

                const externalId = getContentIdForUrl(url)
                const normalizedUrl = normalizeUrl(url)
                if (!this.state.user?.id) {
                    return yield* Effect.fail(
                        new Error('User is not authenticated'),
                    )
                }
                const contentInfoFiber = yield* Effect.forkScoped(
                    Effect.result(
                        tryAsync(() =>
                            this.deps.bgModules.pageInteractions.getPersonalPageStatus(
                                { externalId, normalizedUrl },
                            ),
                        ),
                    ),
                    { startImmediately: true },
                )
                yield* tryAsync(() =>
                    this.deps.services.globalUIBrowser.waitForPageLoad(),
                )
                if (signal.aborted || !isCurrent()) return
                let provisionalContentEntity: CachedContentEntity
                if (isSharedContentType(contentType)) {
                    provisionalContentEntity = yield* tryAsync(() =>
                        this.createUnsavedSharedContentEntity({
                            contentType,
                            url,
                            externalId,
                        }),
                    )
                } else {
                    const pageMetadata = yield* tryAsync(() =>
                        this.deps.services.contentExtraction.getPageMetadata(),
                    )
                    if (signal.aborted || !isCurrent()) return
                    const { contentId } = yield* tryAsync(() =>
                        generateDeterministicCurrentPageIds(userId, {
                            contentType,
                            externalId,
                            publicWebScope: pageMetadata.public_web_scope,
                        }),
                    )
                    provisionalContentEntity = {
                        id: contentId,
                        external_id: externalId,
                        title: normalizeCurrentPageTitle(document.title),
                        url: pageMetadata.url,
                        normalized_url: pageMetadata.normalized_url,
                        canonical_url: pageMetadata.canonical_url,
                        favicon_url: pageMetadata.favicon_url,
                        description: pageMetadata.description,
                        keywords: pageMetadata.keywords,
                        author: pageMetadata.author,
                        published_at: pageMetadata.published_at,
                        created_at: pageMetadata.created_at,
                        updated_at: pageMetadata.updated_at,
                        type: contentType,
                        user_id: this.state.user?.id || '',
                        tag_ids: [],
                        public_web_scope: pageMetadata.public_web_scope,
                        public_web_detection_evidence:
                            pageMetadata.public_web_detection_evidence,
                    } as CachedContentEntity
                }

                if (signal.aborted || !isCurrent()) return
                this.updatePageReadyForStorageOps(true, {
                    initialPersonalNoteCount: null,
                    currentContentEntity: provisionalContentEntity.id,
                    contentEntities: {
                        ...this.state.contentEntities,
                        [provisionalContentEntity.id]: {
                            ...provisionalContentEntity,
                            unsaved: true,
                        },
                    },
                    csLoadState: 'success',
                })

                if (
                    contentType === 'youtube' ||
                    contentType === 'youtubeShorts'
                ) {
                    void this.hydrateUnsavedYoutubeMetadata({
                        contentId: provisionalContentEntity.id,
                        externalId,
                        url,
                        previousTitle: _previousTitle,
                    })
                } else if (contentType === 'twitter') {
                    void this.hydrateUnsavedTwitterMetadata({
                        contentId: provisionalContentEntity.id,
                        externalId,
                    })
                }

                const contentInfoResult = yield* Fiber.join(contentInfoFiber)
                if (signal.aborted || !isCurrent()) return
                if (Result.isFailure(contentInfoResult)) {
                    this.setState({ initialPersonalNoteCount: undefined })
                    this.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'yellow',
                        message: 'Could not load saved page status.',
                    })
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error: contentInfoResult.failure,
                        options: {
                            context: 'cs-load-saved-page-state-failed',
                            errorClass: 'yellow',
                        },
                    })
                    return
                }

                const info = contentInfoResult.success
                const currentContentEntity = this.resolveCurrentContentEntity()
                if (
                    currentContentEntity?.id !== provisionalContentEntity.id ||
                    currentContentEntity.unsaved !== true ||
                    this.state.pendingSearchEntries[provisionalContentEntity.id]
                        ?.loadState === 'running'
                ) {
                    this.setState({ initialPersonalNoteCount: undefined })
                    return
                }

                if (info.unsaved) {
                    this.setState({ initialPersonalNoteCount: 0 })
                } else {
                    this.deps.bgModules.pageInteractions.setBadgeText('❤️')
                    this.applySavedCurrentPageEntity(
                        provisionalContentEntity,
                        info.page,
                        info.noteCount,
                    )
                }

                const contentId = info.page?.id ?? provisionalContentEntity.id
                const notesResult = yield* Effect.result(
                    tryAsync(() => this.loadNotesForContentId(contentId)),
                )
                if (signal.aborted || !isCurrent()) return
                if (Result.isFailure(notesResult)) {
                    // The notes loader reports the error in-page. Saving remains available.
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error: notesResult.failure,
                        options: {
                            context: 'cs-load-page-notes-failed',
                            errorClass: 'yellow',
                        },
                    })
                    return
                }
                if (this.state.initialPersonalNoteCount === 0)
                    this.setState({ initialPersonalNoteCount: undefined })
            }),
        ).pipe(
            Effect.catch((error) => {
                if (signal.aborted || !isCurrent()) return Effect.void
                this.updatePageReadyForStorageOps(false, {
                    csLoadState: 'error',
                })
                if ((error as Error).message === 'User is not authenticated') {
                    return Effect.void
                }
                emitErrorToContentScript({
                    logger: this.deps.services.logger,
                    events: this.events,
                    message:
                        'Error loading page info: ' + (error as Error).message,
                    errorCategory: 'yellow',
                })
                return Effect.fail(error)
            }),
        )
    }

    protected async buildSourceContentUnsavedReferenceForNoteSave(
        targetContentId: ContentEntity['id'],
    ): Promise<SaveContentUnsavedReference | undefined> {
        const currentContentEntity = this.resolveCurrentContentEntity()
        if (
            this.state.currentContentEntity !== targetContentId ||
            currentContentEntity == null
        ) {
            return undefined
        }

        const hasPendingCurrentEntitySave =
            this.hasInFlightSourceContentSave(targetContentId)

        if (
            currentContentEntity.unsaved !== true &&
            !hasPendingCurrentEntitySave
        ) {
            if (
                currentContentEntity.type !== 'web' ||
                typeof currentContentEntity.external_id !== 'string' ||
                currentContentEntity.external_id.length === 0
            ) {
                return undefined
            }

            const userId = this.state.user?.id
            if (!userId) {
                return undefined
            }

            const request = await this.buildCurrentPageSaveRequest({
                currentContentEntity,
            })
            const externalId =
                typeof request.data.external_id === 'string' &&
                request.data.external_id.length > 0
                    ? request.data.external_id
                    : currentContentEntity.external_id
            const publicWebScope =
                (request.data as Partial<PageEntity>).public_web_scope ??
                (currentContentEntity as Partial<PageEntity>).public_web_scope
            const { contentId: currentLocalContentId } =
                await generateDeterministicCurrentPageIds(this.state.user?.id, {
                    contentType: 'web',
                    externalId,
                    publicWebScope,
                })
            if (currentContentEntity.id === currentLocalContentId) {
                return undefined
            }

            return {
                clientReferenceId: targetContentId,
                entity: {
                    ...request.data,
                    id: currentContentEntity.id,
                    type: 'web',
                } as SaveContentUnsavedReference['entity'],
            }
        }

        const request = await this.buildCurrentPageSaveRequest({
            currentContentEntity,
        })
        return {
            clientReferenceId: targetContentId,
            entity: {
                ...request.data,
                type: currentContentEntity.type,
            } as SaveContentUnsavedReference['entity'],
        }
    }

    saveCurrentPageAndWait = async () => {
        if (this.checkExtensionValidity()) {
            return
        }
        if (!this.isPageReadyForStorageOps()) {
            return
        }
        try {
            return await this.runCurrentPageSave({
                awaitResult: true,
                blockTab: true,
                responseMode: 'content',
            })
        } catch (error) {
            this.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: formatSavePageErrorMessage(error),
            })
            throw error
        }
    }

    saveCurrentPage = async () => {
        if (this.checkExtensionValidity()) {
            return
        }
        if (!this.isPageReadyForStorageOps()) {
            return
        }
        try {
            await this.runCurrentPageSave({
                awaitResult:
                    this.resolveCurrentContentEntity()?.type !== 'youtube',
                blockTab: false,
                responseMode: 'receipt',
            })
        } catch {
            return
        }
    }
}
