import type { ReaderDocumentPagePart } from '@/features/in-page-ui/phone-shell/types'
import {
    VIEWER_CONTENT_BRIDGE_APPLY_PARENT_STATE_METHOD,
    VIEWER_CONTENT_BRIDGE_FRAME_STATE_UPDATE_EVENT,
    VIEWER_CONTENT_BRIDGE_PARENT_STATE_UPDATE_EVENT,
    VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
} from '@/features/content-viewer/live-web-bridge'
import type { MobilePageHelperContentScriptInterface } from '@/features/in-page-ui/page-helper/types'
import {
    PAGE_HELPER_ALLOWED_CALLS,
    PAGE_HELPER_CONTENT_SCRIPT_MODULE,
    type PageHelperAllowedModule,
} from '@/features/mobile-browser/page-bridge/protocol'
import { createRpcClientForModule } from '@/features/web-extension-rpc'
import type { OptionsContextType } from '@/options-script/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type { MobileSidebarPageBridgeTransport } from '../types'
import {
    isInPageScope,
    type ResolvedMobileSidebarPageScope,
} from './page-scope'
import {
    createPageHelperScopedModules,
    readPageContent,
    type PageHelperScopeAccess,
} from './scoped-modules'
import {
    buildPageStateUpdate,
    filterPageUiEvent,
    isPageSidebarIntentEvent,
    mergePageFrameState,
} from './state-sync'

const PAGE_HELPER_CALL_TIMEOUT_MS = 20_000

/** Sidebar UI events the page acts on, besides scrolling to a highlight. */
const SIDEBAR_TO_PAGE_EVENT_TYPES = new Set<ExtUIEvent['type']>([
    'rerenderHighlights',
    'annotationVisibilityModeChanged',
])

export interface MobileSidebarPageBridgeScope extends PageHelperScopeAccess {
    /** The resolved scope of the current page, or null while it resolves. */
    getScope(): ResolvedMobileSidebarPageScope | null
    /** Title the app reported for the current page, even before its scope resolves. */
    getPageTitle?(): string | null
    /** The page helper of the current document said it listens. */
    isPageHelperReady(): boolean
    /** The page says its page is saved; the sidebar view checks that. */
    onPageReportsSaved(scope: ResolvedMobileSidebarPageScope): void
    /**
     * A page UI event the page helper also sends as a sidebar command:
     * `event` is the checked event, or null when it was dropped.
     */
    onPageSidebarIntent(event: ExtUIEvent | null): void
}

/**
 * The sidebar view's side of the bridge to the page helper in the website
 * view, over the app's relay. It serves the page only the scoped modules of
 * `PAGE_HELPER_ALLOWED_CALLS`, pushes only the page's own state, merges back
 * only the page's highlights and notes, and passes only the listed UI events
 * in either direction. No background-module event reaches the page.
 */
export class MobileSidebarPageBridge implements ReaderDocumentPagePart {
    /** The page helper's content-script module. Its answers are untrusted. */
    readonly pageHelper: MobilePageHelperContentScriptInterface
    private readonly cleanups: Array<() => void> = []
    private isRelayingPageEvent = false
    private lastPushedState: string | null = null
    private isStatePushScheduled = false
    /** Page messages run one after another, in the order they came. */
    private pageMessages: Promise<void> = Promise.resolve()

    constructor(
        private readonly deps: {
            /**
             * The app's relay here; the desktop viewer passes its iframe's
             * postMessage transport.
             */
            transport: MobileSidebarPageBridgeTransport
            context: Pick<
                OptionsContextType,
                'bgModules' | 'globalLogic' | 'events'
            >
            scope: MobileSidebarPageBridgeScope
            reportError(error: unknown, context: string): void
        },
    ) {
        // An unanswered call fails after the timeout and is forgotten.
        this.pageHelper = createRpcClientForModule<
            Record<
                typeof PAGE_HELPER_CONTENT_SCRIPT_MODULE,
                MobilePageHelperContentScriptInterface
            >
        >(deps.transport, PAGE_HELPER_CONTENT_SCRIPT_MODULE, {
            timeoutMs: PAGE_HELPER_CALL_TIMEOUT_MS,
        })
    }

    start(): void {
        const { transport, context, scope } = this.deps
        const modules = createPageHelperScopedModules({
            bgModules: context.bgModules,
            globalLogic: context.globalLogic,
            scopeAccess: scope,
            reportError: this.deps.reportError,
        })
        for (const moduleName of Object.keys(
            PAGE_HELPER_ALLOWED_CALLS,
        ) as PageHelperAllowedModule[]) {
            transport.register(moduleName, modules[moduleName])
        }
        this.cleanups.push(() => {
            for (const moduleName of Object.keys(PAGE_HELPER_ALLOWED_CALLS)) {
                transport.unregister(moduleName)
            }
        })

        this.cleanups.push(
            transport.on(
                VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
                VIEWER_CONTENT_BRIDGE_FRAME_STATE_UPDATE_EVENT,
                (update) => {
                    const receivedScope = scope.getScope()
                    if (receivedScope) {
                        this.enqueuePageMessage(() =>
                            this.handlePageState({
                                scope: receivedScope,
                                update,
                            }),
                        )
                    }
                },
            ),
            transport.on(PAGE_HELPER_CONTENT_SCRIPT_MODULE, 'event', (event) =>
                this.enqueuePageMessage(async () =>
                    this.handlePageEvent(event),
                ),
            ),
            context.globalLogic.registerReaderDocumentPagePart(
                () => scope.getScope()?.pageId,
                this,
            ),
            context.events.listen((event) => this.handleSidebarEvent(event)),
            context.globalLogic.subscribe(() => this.scheduleStatePush()),
            context.globalLogic.plugins.settings.subscribe(() =>
                this.scheduleStatePush(),
            ),
            context.globalLogic.plugins.highlightAnchoring.subscribe(() =>
                this.scheduleStatePush(),
            ),
        )
    }

    /** The page helper of the previous document will not answer. */
    cancelPageHelperCalls(): void {
        this.deps.transport.rejectPendingCalls(new Error('The page changed'))
    }

    stop(): void {
        for (const cleanup of this.cleanups.splice(0)) {
            cleanup()
        }
    }

    /**
     * Sends the page its whole state: when its page helper is ready, which
     * also answers once the helper applied it, and when the page changes.
     */
    async pushInitialState(): Promise<void> {
        const update = this.buildStateUpdate()
        this.lastPushedState = JSON.stringify(update)
        await this.deps.transport.call(
            VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
            VIEWER_CONTENT_BRIDGE_APPLY_PARENT_STATE_METHOD,
            [update],
            { timeoutMs: PAGE_HELPER_CALL_TIMEOUT_MS },
        )
    }

    scheduleStatePush(): void {
        if (this.isStatePushScheduled) {
            return
        }
        this.isStatePushScheduled = true
        queueMicrotask(() => {
            this.isStatePushScheduled = false
            // Only to a page helper of the current document, which gets the
            // whole state when it says it listens.
            if (!this.deps.scope.isPageHelperReady()) {
                return
            }
            const update = this.buildStateUpdate()
            const serialized = JSON.stringify(update)
            if (serialized === this.lastPushedState) {
                return
            }
            this.lastPushedState = serialized
            this.emitToPage(
                VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
                VIEWER_CONTENT_BRIDGE_PARENT_STATE_UPDATE_EVENT,
                update,
            )
        })
    }

    private buildStateUpdate() {
        return buildPageStateUpdate({
            globalLogic: this.deps.context.globalLogic,
            scope: this.deps.scope.getScope(),
            pageTitle: this.deps.scope.getPageTitle?.() ?? null,
        })
    }

    private emitToPage(
        moduleName: string,
        eventName: string,
        payload: unknown,
    ) {
        try {
            void this.deps.transport.emit(moduleName, eventName, [payload])
        } catch (error) {
            this.deps.reportError(error, `mobile-sidebar:emit-${eventName}`)
        }
    }

    private enqueuePageMessage(handle: () => Promise<void>): void {
        this.pageMessages = this.pageMessages
            .then(handle)
            .catch((error) =>
                this.deps.reportError(error, 'mobile-sidebar:page-message'),
            )
    }

    private async handlePageState({
        scope,
        update,
    }: {
        scope: ResolvedMobileSidebarPageScope
        update: unknown
    }): Promise<void> {
        if (!this.deps.scope.isCurrentScope(scope)) {
            return
        }
        const { pageReportsSaved } = await mergePageFrameState({
            globalLogic: this.deps.context.globalLogic,
            scope,
            update,
            isCurrentScope: () => this.deps.scope.isCurrentScope(scope),
        })
        if (pageReportsSaved && this.deps.scope.isCurrentScope(scope)) {
            this.deps.scope.onPageReportsSaved(scope)
        }
    }

    private handlePageEvent(event: unknown): void {
        const checkedEvent = filterPageUiEvent({
            globalLogic: this.deps.context.globalLogic,
            scope: this.deps.scope.getScope(),
            event,
        })
        if (isPageSidebarIntentEvent(event)) {
            this.deps.scope.onPageSidebarIntent(checkedEvent)
            return
        }
        if (!checkedEvent) {
            return
        }
        this.isRelayingPageEvent = true
        try {
            this.deps.context.events.emitDetached(checkedEvent)
        } finally {
            this.isRelayingPageEvent = false
        }
    }

    async extractPageContent(): Promise<{ text: string; html: string }> {
        const { scope } = this.deps
        const page = await scope.requireScope()
        if (!scope.isPageHelperReady() || !scope.isCurrentScope(page)) {
            throw new Error('The reader page is not ready')
        }
        const content: unknown = await this.pageHelper.extractPageContent()
        if (!scope.isCurrentScope(page) || !scope.isPageHelperReady()) {
            throw new Error('The reader page changed')
        }
        return readPageContent(content)
    }

    async anchorAndScrollToSelector({
        contentId,
    }: {
        contentId: string
    }): Promise<void> {
        if (this.isRelayingPageEvent || !this.deps.scope.isPageHelperReady())
            return
        const scope = this.deps.scope.getScope()
        if (
            scope &&
            isInPageScope(this.deps.context.globalLogic.state, scope, contentId)
        ) {
            await this.pageHelper.anchorAndScrollToSelector({ contentId })
        }
    }

    private handleSidebarEvent(event: ExtUIEvent): void {
        if (this.isRelayingPageEvent || !this.deps.scope.isPageHelperReady()) {
            return
        }
        if (!SIDEBAR_TO_PAGE_EVENT_TYPES.has(event.type)) {
            return
        }
        this.emitToPage(
            PAGE_HELPER_CONTENT_SCRIPT_MODULE,
            'event',
            event.type === 'annotationVisibilityModeChanged'
                ? { type: event.type, showOnlyMyNotes: event.showOnlyMyNotes }
                : { type: event.type },
        )
    }
}
