import { Logic } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { ExternalCurrentPage } from '@/features/global-ui-state/ui/base-logic'
import {
    MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE,
    MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE,
    MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE,
    MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
    MOBILE_SIDEBAR_READY_MESSAGE_TYPE,
    type MobileSidebarPageContext,
    type MobileSidebarPanelMessage,
} from '@/features/mobile-browser/page-bridge/protocol'
import {
    isMobileSidebarDrawerAction,
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    type MobileSidebarDrawerAction,
} from '@/features/mobile-browser/ui/mobile-browser-messages'
import type { PageContent } from '@/features/page-interactions/types'
import type { OptionsContextType } from '@/options-script/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import { resolveUserLibraryIdByAnyId } from '@/ui-scripts/content-entity-cache'
import { SaveInsufficientCreditsError } from '@app/common/features/entitlements/save-insufficient-credits-error'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import { MobileSidebarPageBridge } from '../page-bridge'
import {
    addLoadedPageItems,
    createPageScope,
    getPageIdentity,
    isEntityOfPage,
    isInPageScope,
    type MobileSidebarPageScope,
    type ResolvedMobileSidebarPageScope,
} from '../page-bridge/page-scope'
import { MAX_PAGE_HTML_LENGTH } from '../page-bridge/scoped-modules'
import type { MobileSidebarPageRuntime } from '../types'
import {
    COMMAND_SURFACE_LOADING_TIMEOUT_MS,
    COMMAND_SURFACE_TIMEOUT_MS,
    PAGE_INTENT_COMMAND_WINDOW_MS,
    PAGE_SAVE_FORBIDDEN_FIELDS,
    PAGE_SCOPE_WAIT_MS,
} from './logic-constants'
import {
    buildUnsavedPageEntity,
    isLibraryPageUrl,
    isPlainObject,
    readPageContext,
} from './page-entity-helpers'

/** `overlay` on a phone, `side` next to the page on tablets and desktops. */
export type MobileSidebarLayout = 'overlay' | 'side'

interface MobileSidebarPageDeps {
    context: OptionsContextType
    layout: MobileSidebarLayout
    window: Window
    runtime: MobileSidebarPageRuntime
}

interface MobileSidebarPageState {
    /** Where the sidebar's sheets and popovers render. */
    portalRoot: HTMLElement | null
    /** A full-screen overlay (e.g. out of credits) shows in this view. */
    hasFullScreenOverlay: boolean
}

/**
 * The mobile sidebar view: the Memex page the app shows as a panel over or
 * next to the website view. It holds the page scope the app reports, serves
 * the page helper through the scoped bridge, turns the app's commands into
 * sidebar events, and tells the app when to show or hide the panel.
 */
export class MobileSidebarPageLogic extends Logic<
    MobileSidebarPageDeps,
    MobileSidebarPageState
> {
    private bridge: MobileSidebarPageBridge | null = null
    private scope: MobileSidebarPageScope | null = null
    private pageResolveRequest = new LatestRequest(this.signal)
    private pageSavedStateRequest = new LatestRequest(this.signal)
    private pageContentRequest = new LatestRequest(this.signal)
    /** Calls waiting for their document's scope to resolve. */
    private scopeWaiters: Array<{
        scope: MobileSidebarPageScope
        settle(): void
        cancel(): void
    }> = []
    private pageHelperReadyDocumentKey: string | null = null
    /** The website view's document the app last reported. */
    private documentKey: string | null = null
    private latestPageContent: {
        documentKey: string
        content: PageContent
    } | null = null
    private pendingPageIntents: Array<{ at: number; isAccepted: boolean }> = []
    private sidebarSurface: { isVisible: boolean; widthPx: number | null } = {
        isVisible: false,
        widthPx: null,
    }
    private lastPanelMessage: string | null = null
    /** The sidebar loads lazily; what the person asked for until it runs. */
    private isSidebarMounted = false
    private pendingSidebarRequest: (() => void) | null = null
    private commandSurfaceTimer: ReturnType<typeof setTimeout> | null = null

    constructor(deps: MobileSidebarPageDeps) {
        super({
            deps,
            initialState: { portalRoot: null, hasFullScreenOverlay: false },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.pageResolveRequest = new LatestRequest(this.signal)
        this.pageSavedStateRequest = new LatestRequest(this.signal)
        this.pageContentRequest = new LatestRequest(this.signal)
        const { context, runtime, window: viewWindow } = this.deps
        const { transport } = runtime
        // Relayed messages belong to the app's current document; others drop.
        runtime.startTransport(() => this.documentKey)
        const bridge = new MobileSidebarPageBridge({
            transport,
            context,
            scope: {
                getScope: this.getResolvedScope,
                getPageTitle: () => this.scope?.title?.trim() || null,
                isPageHelperReady: () =>
                    this.scope != null &&
                    this.pageHelperReadyDocumentKey === this.scope.documentKey,
                requireScope: this.requireScope,
                isCurrentScope: (scope) => this.scope === scope,
                onPageSaveSettled: this.refreshPageSavedState,
                onPageReportsSaved: this.refreshPageSavedState,
                onPageSidebarIntent: this.handlePageSidebarIntent,
            },
            reportError: this.reportError,
        })
        this.bridge = bridge
        bridge.start()
        this.registerCleanup(() => {
            bridge.stop()
            runtime.stopTransport()
        })

        context.globalLogic.setExternalCurrentPage(this.buildExternalPage())
        this.registerCleanup(() =>
            context.globalLogic.setExternalCurrentPage(null),
        )

        const overlayStore = context.globalLogic.fullScreenOverlayStore
        this.registerCleanup(
            overlayStore.subscribe(() => {
                this.setState({
                    hasFullScreenOverlay: overlayStore.getSnapshot() != null,
                })
                this.syncPanel()
            }),
        )

        viewWindow.addEventListener(
            MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
            this.handleNativeMessage,
        )
        this.registerCleanup(() =>
            viewWindow.removeEventListener(
                MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
                this.handleNativeMessage,
            ),
        )
        this.registerCleanup(() => {
            if (this.commandSurfaceTimer != null) {
                clearTimeout(this.commandSurfaceTimer)
            }
            this.cancelScopeWaiters()
        })

        const readyMessage = { type: MOBILE_SIDEBAR_READY_MESSAGE_TYPE }
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- runtime.messaging.postMessage sends to the React Native WebView bridge and takes one message object with no targetOrigin
        runtime.messaging.postMessage(readyMessage)
        // The side layout's width is known once the sidebar reports it.
        if (this.deps.layout === 'overlay') {
            this.syncPanel({ force: true })
        }
    }

    /** Callback ref of the element the sidebar's sheets render into. */
    setPortalRoot = (element: HTMLElement | null): void => {
        if (this.state.portalRoot !== element) {
            this.setState({ portalRoot: element })
        }
    }

    /** The sidebar reports whether one of its surfaces shows, and its width. */
    handleSidebarPanelChange = (panel: {
        isVisible: boolean
        widthPx: number
    }): void => {
        const wasVisible = this.sidebarSurface.isVisible
        const hadWidth = this.sidebarSurface.widthPx != null
        this.sidebarSurface = panel
        if (!this.isSidebarMounted) {
            this.isSidebarMounted = true
            const request = this.pendingSidebarRequest
            this.pendingSidebarRequest = null
            // After the sidebar's own listeners, which start in this commit.
            if (request) {
                setTimeout(request, 0)
            }
        }
        if (panel.isVisible && !wasVisible) {
            void this.refreshPageContent()
        }
        this.syncPanel({ force: !hadWidth })
    }

    private reportError = (error: unknown, context: string): void => {
        this.deps.context.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'yellow' },
        })
    }

    /** Tells the app to show or hide the panel, with the view's layout. */
    private syncPanel(options?: { force?: boolean }): void {
        const { layout } = this.deps
        if (layout === 'side' && this.sidebarSurface.widthPx == null) {
            return
        }
        const isOpen =
            this.sidebarSurface.isVisible ||
            this.deps.context.globalLogic.fullScreenOverlayStore.getSnapshot() !=
                null
        const message: MobileSidebarPanelMessage = {
            type: MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
            request: isOpen ? 'open' : 'close',
            layout,
            ...(layout === 'side'
                ? { sideWidthPx: this.sidebarSurface.widthPx ?? undefined }
                : {}),
        }
        const serialized = JSON.stringify(message)
        if (!options?.force && serialized === this.lastPanelMessage) {
            return
        }
        this.lastPanelMessage = serialized
        if (isOpen && this.commandSurfaceTimer != null) {
            clearTimeout(this.commandSurfaceTimer)
            this.commandSurfaceTimer = null
        }
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- runtime.messaging.postMessage sends to the React Native WebView bridge and takes one message object with no targetOrigin
        this.deps.runtime.messaging.postMessage(message)
    }

    /**
     * The app opened the panel for a command. If no surface shows soon after,
     * the panel closes again, so it never covers the page empty.
     */
    private expectCommandSurface(): void {
        if (this.commandSurfaceTimer != null) {
            clearTimeout(this.commandSurfaceTimer)
        }
        this.commandSurfaceTimer = setTimeout(
            () => {
                this.commandSurfaceTimer = null
                this.syncPanel({ force: true })
            },
            this.isSidebarMounted
                ? COMMAND_SURFACE_TIMEOUT_MS
                : COMMAND_SURFACE_LOADING_TIMEOUT_MS,
        )
    }

    private handleNativeMessage = (event: Event): void => {
        const message = (event as CustomEvent<unknown>).detail
        if (!isPlainObject(message)) {
            return
        }
        if (message.type === MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE) {
            const context = readPageContext(message.context)
            if (context) {
                this.applyPageContext(context)
            }
            return
        }
        if (message.type === MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE) {
            if (
                typeof message.documentKey === 'string' &&
                message.documentKey === this.scope?.documentKey
            ) {
                this.pageHelperReadyDocumentKey = message.documentKey
                void this.syncPageHelper()
            }
            return
        }
        if (message.type === MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE) {
            if (isMobileSidebarDrawerAction(message.action)) {
                this.runCommand(
                    message.action,
                    typeof message.selectorId === 'string'
                        ? message.selectorId
                        : undefined,
                    typeof message.triggerViewportY === 'number'
                        ? message.triggerViewportY
                        : undefined,
                )
            }
            return
        }
        if (
            message.type === MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE &&
            message.request === 'close'
        ) {
            // The app closed the panel itself (hardware Back): the sidebar
            // closes too, and reports that as it does.
            this.deps.context.events.emitDetached({ type: 'sidebarClose' })
        }
    }

    // ---- Page scope -------------------------------------------------------

    private getResolvedScope = (): ResolvedMobileSidebarPageScope | null =>
        this.scope?.pageId != null
            ? (this.scope as ResolvedMobileSidebarPageScope)
            : null

    /**
     * The scope of the document current when a page call came in. A call
     * that arrives while it resolves waits for that same scope; another
     * document or URL fails it, so it never acts on a later page.
     */
    private requireScope = (): Promise<ResolvedMobileSidebarPageScope> => {
        const scope = this.scope
        if (!scope) {
            return Promise.reject(new Error('The app reported no page'))
        }
        if (scope.pageId != null) {
            return Promise.resolve(scope as ResolvedMobileSidebarPageScope)
        }
        return new Promise((resolve, reject) => {
            const waiter = {
                scope,
                settle: () => {
                    clearTimeout(timeout)
                    resolve(scope as ResolvedMobileSidebarPageScope)
                },
                cancel: () => {
                    clearTimeout(timeout)
                    reject(new Error('The page changed'))
                },
            }
            const timeout = setTimeout(() => {
                this.scopeWaiters = this.scopeWaiters.filter(
                    (item) => item !== waiter,
                )
                reject(new Error('The page is not ready for Memex yet'))
            }, PAGE_SCOPE_WAIT_MS)
            this.scopeWaiters.push(waiter)
        })
    }

    private settleScopeWaiters(scope: MobileSidebarPageScope): void {
        const waiters = this.scopeWaiters.filter(
            (waiter) => waiter.scope === scope,
        )
        this.scopeWaiters = this.scopeWaiters.filter(
            (waiter) => waiter.scope !== scope,
        )
        for (const waiter of waiters) {
            waiter.settle()
        }
    }

    private cancelScopeWaiters(): void {
        for (const waiter of this.scopeWaiters.splice(0)) {
            waiter.cancel()
        }
    }

    private buildExternalPage(): ExternalCurrentPage {
        return {
            url: this.scope?.pageUrl ?? '',
            title: this.scope?.title ?? '',
            getLatestPageContent: () =>
                this.latestPageContent?.documentKey === this.scope?.documentKey
                    ? (this.latestPageContent?.content ?? null)
                    : null,
            saveCurrentPage: () => this.saveCurrentPage(),
        }
    }

    /**
     * A page context from the app. A new document or URL starts a new page
     * scope; only the title changing keeps it.
     */
    private applyPageContext(context: MobileSidebarPageContext): void {
        const { globalLogic } = this.deps.context
        const previous = this.scope
        if (previous?.documentKey !== context.documentKey) {
            this.documentKey = context.documentKey
            // Calls to the previous document's page helper are not answered.
            this.bridge?.cancelPageHelperCalls()
            this.pageHelperReadyDocumentKey = null
            this.pendingPageIntents = []
        }
        if (
            previous &&
            previous.documentKey === context.documentKey &&
            previous.pageUrl === context.url
        ) {
            const nextTitle = context.title ?? previous.title
            if (nextTitle !== previous.title) {
                previous.title = nextTitle
                globalLogic.setExternalCurrentPage(this.buildExternalPage())
                this.bridge?.scheduleStatePush()
            }
            return
        }

        this.pageResolveRequest.cancel()
        this.pageSavedStateRequest.cancel()
        this.pageContentRequest.cancel()
        this.cancelScopeWaiters()
        this.latestPageContent = null
        this.scope = context.url
            ? createPageScope({
                  documentKey: context.documentKey,
                  pageUrl: context.url,
                  title: context.title ?? '',
              })
            : null
        globalLogic.setExternalCurrentPage(this.buildExternalPage())
        globalLogic.setViewerStorageReady(false)
        globalLogic.setCurrentContentEntity(undefined)
        this.bridge?.scheduleStatePush()
        if (this.scope && isLibraryPageUrl(this.scope.pageUrl)) {
            void this.resolvePageScope(this.scope)
        }
    }

    private async waitForUser(signal: AbortSignal): Promise<string | null> {
        const { globalLogic } = this.deps.context
        if (globalLogic.state.user?.id) {
            return globalLogic.state.user.id
        }
        return new Promise((resolve) => {
            const unsubscribe = globalLogic.subscribe(() => {
                const userId = globalLogic.state.user?.id
                if (userId) {
                    unsubscribe()
                    resolve(userId)
                }
            })
            signal.addEventListener('abort', () => {
                unsubscribe()
                resolve(null)
            })
        })
    }

    /**
     * Resolves the page's content entity from its URL, as the in-page code
     * did: the saved entity of the person's library, or the unsaved one with
     * the deterministic id. Then loads the page's notes.
     */
    private async resolvePageScope(
        scope: MobileSidebarPageScope,
    ): Promise<void> {
        const signal = this.pageResolveRequest.start()
        const { globalLogic, bgModules } = this.deps.context
        try {
            const userId = await this.waitForUser(signal)
            if (!userId || signal.aborted) {
                return
            }
            const url = scope.pageUrl
            const identity = getPageIdentity(url)
            if (!identity) {
                return
            }
            const { externalId } = identity
            const info =
                await bgModules.pageInteractions.getContentInfoByExternalId({
                    externalId,
                    normalizedUrl: normalizeUrl(url),
                })
            if (signal.aborted) {
                return
            }
            // A saved item of another site never becomes this page.
            if (info.page && !isEntityOfPage(info.page, url)) {
                throw new Error(
                    'The saved item for this URL is of another site',
                )
            }
            const entity: ContentEntity & { unsaved: boolean } = info.page
                ? { ...info.page, unsaved: false }
                : await buildUnsavedPageEntity({
                      url,
                      contentType: identity.type,
                      title: scope.title,
                      externalId,
                      userId,
                  })
            if (signal.aborted) {
                return
            }
            globalLogic.addContentEntitiesToCache([entity])
            await this.loadAuthoritativePageItems({
                scope,
                pageId: entity.id,
                signal,
            })
            if (signal.aborted || this.scope !== scope) {
                return
            }
            scope.pageId = entity.id
            globalLogic.activateViewerContent(entity.id, {
                readyForStorageOps: true,
            })
            this.settleScopeWaiters(scope)
            this.bridge?.scheduleStatePush()
            if (this.pageHelperReadyDocumentKey === scope.documentKey) {
                void this.syncPageHelper()
            }
        } catch (error) {
            if (!signal.aborted) {
                this.reportError(error, 'mobile-sidebar:resolve-page')
            }
        }
    }

    /**
     * Loads the page's notes from the backend. The highlights and the
     * person's own notes found then are the ones the page may change. Page
     * state merges into the cache only highlights already allowed or with
     * an id derived from this page, so nothing the page made up is taken.
     */
    private async loadAuthoritativePageItems({
        scope,
        pageId,
        signal,
    }: {
        scope: MobileSidebarPageScope
        pageId: string
        signal: AbortSignal
    }): Promise<void> {
        const { globalLogic } = this.deps.context
        await globalLogic.loadNotesForContentId(pageId, true)
        if (signal.aborted || this.scope !== scope) {
            return
        }
        const getLoadState = () =>
            globalLogic.state.notesLoadStateByContentEntityId[pageId]
        if (getLoadState() === 'running') {
            // The cache returns early when another caller already started the read.
            await new Promise<void>((resolve) => {
                const finish = () => {
                    unsubscribe()
                    signal.removeEventListener('abort', finish)
                    resolve()
                }
                const unsubscribe = globalLogic.subscribe(() => {
                    if (getLoadState() !== 'running') {
                        finish()
                    }
                })
                signal.addEventListener('abort', finish, { once: true })
            })
            if (signal.aborted || this.scope !== scope) {
                return
            }
        }
        if (getLoadState() !== 'success') {
            throw new Error('The notes for this page could not be loaded')
        }
        addLoadedPageItems(globalLogic.state, { ...scope, pageId })
    }

    /**
     * A save through the page may have saved the page itself. The server
     * says which entity the page is now.
     */
    private refreshPageSavedState = (
        scope: ResolvedMobileSidebarPageScope,
    ): void => {
        const { globalLogic, bgModules } = this.deps.context
        if (
            this.scope !== scope ||
            globalLogic.state.contentEntities[scope.pageId]?.unsaved !== true
        ) {
            return
        }
        const identity = getPageIdentity(scope.pageUrl)
        if (!identity) {
            return
        }
        const signal = this.pageSavedStateRequest.start()
        void (async () => {
            const info =
                await bgModules.pageInteractions.getContentInfoByExternalId({
                    externalId: identity.externalId,
                    normalizedUrl: normalizeUrl(scope.pageUrl),
                })
            if (
                signal.aborted ||
                !info.page ||
                this.scope !== scope ||
                !isEntityOfPage(info.page, scope.pageUrl)
            ) {
                return
            }
            this.applySavedPage(scope, info.page)
        })().catch((error) =>
            this.reportError(error, 'mobile-sidebar:refresh-saved-page'),
        )
    }

    private applySavedPage(
        scope: ResolvedMobileSidebarPageScope,
        savedEntity: ContentEntity,
    ): void {
        const { globalLogic } = this.deps.context
        globalLogic.addContentEntitiesToCache([
            { ...savedEntity, unsaved: false } as ContentEntity,
        ])
        if (savedEntity.id !== scope.pageId) {
            scope.pageId = savedEntity.id
            globalLogic.activateViewerContent(savedEntity.id, {
                readyForStorageOps: true,
            })
            const signal = this.signal
            void this.loadAuthoritativePageItems({
                scope,
                pageId: savedEntity.id,
                signal,
            }).catch((error) =>
                this.reportError(error, 'mobile-sidebar:load-saved-notes'),
            )
        }
        this.bridge?.scheduleStatePush()
    }

    /**
     * The page helper of the current document listens: it gets the whole
     * page state, and its page content is read for AI.
     */
    private async syncPageHelper(): Promise<void> {
        const bridge = this.bridge
        if (!bridge) {
            return
        }
        const signal = this.signal
        try {
            await bridge.pushInitialState()
        } catch (error) {
            this.reportError(error, 'mobile-sidebar:push-page-state')
        }
        if (signal.aborted) {
            return
        }
        await this.refreshPageContent()
    }

    /** Reads the page's content for AI; HTML over the size limit is dropped. */
    private async refreshPageContent(): Promise<void> {
        const scope = this.scope
        const bridge = this.bridge
        if (
            !scope ||
            !bridge ||
            this.pageHelperReadyDocumentKey !== scope.documentKey
        ) {
            return
        }
        const signal = this.pageContentRequest.start()
        try {
            const { html: cleanedHtml, text: innerText } =
                await bridge.extractPageContent()
            if (signal.aborted || this.scope !== scope) return
            this.latestPageContent = {
                documentKey: scope.documentKey,
                content: { cleanedHtml, innerText },
            }
        } catch (error) {
            if (signal.aborted || this.scope !== scope) return
            this.reportError(error, 'mobile-sidebar:read-page-content')
        }
    }

    /**
     * Saves the page with the page helper's save request. The page's fields
     * are untrusted: its URL and ids come from the app's page context, and
     * the save needs credits like the in-page save did.
     */
    private async saveCurrentPage(): Promise<void> {
        const { globalLogic } = this.deps.context
        const scope = this.getResolvedScope()
        const bridge = this.bridge
        if (!scope || !bridge) {
            throw new Error('The page is not ready to save')
        }
        const current = globalLogic.state.contentEntities[scope.pageId]
        if (!current || current.unsaved !== true) {
            return
        }
        if (!globalLogic.isActionAllowed({ showPricingModal: true })) {
            throw new SaveInsufficientCreditsError()
        }
        const request: unknown =
            await bridge.pageHelper.getCurrentPageSaveRequest()
        if (this.scope !== scope) {
            throw new Error('The page changed before it could be saved')
        }
        const data =
            isPlainObject(request) && isPlainObject(request.data)
                ? request.data
                : {}
        const pageFields = { ...data }
        for (const field of PAGE_SAVE_FORBIDDEN_FIELDS) {
            delete pageFields[field]
        }
        const html =
            typeof data.html === 'string' &&
            data.html.trim().length > 0 &&
            data.html.length <= MAX_PAGE_HTML_LENGTH
                ? data.html
                : undefined
        const savedEntity = await globalLogic.saveUnsavedContentEntity({
            ...current,
            ...pageFields,
            id: current.id,
            type:
                current.type === 'web' && data.type === 'substack'
                    ? 'substack'
                    : current.type,
            url: scope.pageUrl,
            normalized_url: normalizeUrl(scope.pageUrl),
            external_id: current.external_id,
            ...(html ? { html } : {}),
            unsaved: true,
        } as ContentEntity)
        if (savedEntity && this.scope === scope) {
            this.applySavedPage(scope, savedEntity)
        }
    }

    // ---- Commands and page intents ----------------------------------------

    /**
     * A page UI event the page helper also sends as a command: a checked
     * event runs now, and the command that follows only opens the panel.
     */
    private handlePageSidebarIntent = (event: ExtUIEvent | null): void => {
        const now = Date.now()
        this.pendingPageIntents = [
            ...this.pendingPageIntents.filter(
                (intent) => now - intent.at < PAGE_INTENT_COMMAND_WINDOW_MS,
            ),
            { at: now, isAccepted: event != null },
        ].slice(-10)
        if (!event) {
            return
        }
        this.runWhenSidebarMounted(() => {
            if (event.type === 'dashboardSelectorNoteViewRequested') {
                this.openSelectorNotes(event.selectorId)
                return
            }
            this.deps.context.events.emitDetached(event)
        })
    }

    /** The latest request waits for the sidebar while it loads. */
    private runWhenSidebarMounted(request: () => void): void {
        if (this.isSidebarMounted) {
            request()
            return
        }
        this.pendingSidebarRequest = request
    }

    private takePendingPageIntent(): { isAccepted: boolean } | null {
        const now = Date.now()
        this.pendingPageIntents = this.pendingPageIntents.filter(
            (intent) => now - intent.at < PAGE_INTENT_COMMAND_WINDOW_MS,
        )
        return this.pendingPageIntents.shift() ?? null
    }

    /** Opens the notes on a highlight's note, as the dashboard's "view note". */
    private openSelectorNotes(selectorId: string): void {
        const { globalLogic, events } = this.deps.context
        const annotation =
            globalLogic.plugins.highlightAnchoring.findAnnotationsBySelectorId(
                selectorId,
            )[0]
        events.emitDetached({
            type: 'sidebarOpen',
            route: 'notes',
            mode: 'sidebar',
            forceOpen: true,
            ...(annotation ? { notesContentEntityId: annotation.id } : {}),
        })
    }

    private runCommand(
        action: MobileSidebarDrawerAction,
        selectorId: string | undefined,
        triggerViewportY: number | undefined,
    ): void {
        const pageIntent = this.takePendingPageIntent()
        this.expectCommandSurface()
        if (pageIntent?.isAccepted) {
            return
        }
        this.runWhenSidebarMounted(() =>
            this.runSidebarAction(action, selectorId, triggerViewportY),
        )
    }

    private runSidebarAction(
        action: MobileSidebarDrawerAction,
        selectorId: string | undefined,
        triggerViewportY: number | undefined,
    ): void {
        const { globalLogic, events } = this.deps.context
        if (action === 'savePage') {
            this.savePageFromCommand()
            return
        }
        if (action === 'showNotes' && selectorId) {
            const scope = this.getResolvedScope()
            if (scope && isInPageScope(globalLogic.state, scope, selectorId)) {
                this.openSelectorNotes(selectorId)
                return
            }
        }
        if (action === 'askAi') {
            this.openAskAi()
        } else if (action === 'search' || action === 'showNotes') {
            events.emitDetached({
                type: 'sidebarOpen',
                route: action === 'search' ? 'search' : 'notes',
                mode: 'sidebar',
                forceOpen: true,
            })
        } else if (action === 'open') {
            events.emitDetached({
                type: 'sidebarOpen',
                mode: 'sidebar',
                forceOpen: true,
            })
        } else if (action === 'menu') {
            // Next to the page the menu is the sidebar's own, inside it.
            events.emitDetached(
                this.deps.layout === 'overlay'
                    ? { type: 'sidebarMenuOpenRequested', triggerViewportY }
                    : { type: 'sidebarOpen', mode: 'sidebar', forceOpen: true },
            )
        } else {
            events.emitDetached({
                type: 'shortcutTriggered',
                shortcutId: action,
            })
        }
    }

    /**
     * Opens Ask AI about the page. A command can come from the page itself
     * (the app relays the page helper's request), so the run starts only
     * with a tap in the sidebar view, never at once.
     */
    private openAskAi(): void {
        const { globalLogic, events } = this.deps.context
        void this.refreshPageContent()
        const scope = this.getResolvedScope()
        const contentId = scope
            ? (resolveUserLibraryIdByAnyId(globalLogic.state, scope.pageId) ??
              scope.pageId)
            : undefined
        events.emitDetached({
            type: 'sidebarOpen',
            route: 'agent-chat',
            mode: 'sidebar',
            forceOpen: true,
            ...(contentId
                ? {
                      tab: 'summarize',
                      initEditor: { 'memex-reference': { contentId } },
                  }
                : {}),
        })
    }

    /**
     * Saves the page without opening a sidebar surface: the panel closes at
     * once unless the save needs the out-of-credits overlay.
     */
    private savePageFromCommand(): void {
        const save = this.deps.context.globalLogic.savePage()
        this.syncPanel({ force: true })
        void save.catch((error: unknown) => {
            if (error instanceof SaveInsufficientCreditsError) {
                return
            }
            this.reportError(error, 'mobile-sidebar:save-page')
            this.deps.context.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message:
                    'Error saving page: ' +
                    (error instanceof Error ? error.message : String(error)),
            })
        })
    }
}
