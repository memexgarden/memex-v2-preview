import {
    applyViewerContentBridgeStateUpdate,
    VIEWER_CONTENT_BRIDGE_APPLY_PARENT_STATE_METHOD,
    VIEWER_CONTENT_BRIDGE_FRAME_STATE_UPDATE_EVENT,
    VIEWER_CONTENT_BRIDGE_PARENT_STATE_UPDATE_EVENT,
    VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
    type ViewerContentBridgeStateUpdate,
} from '@/features/content-viewer/live-web-bridge'
import type { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import type { MobileSidebarDrawerAction } from '@/features/mobile-browser/types'
import {
    MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH,
    PAGE_HELPER_CONTENT_SCRIPT_MODULE,
    MOBILE_PAGE_CONTENT_MAX_LENGTH,
} from '@/features/mobile-browser/page-bridge/protocol'
import type { PageContent } from '@/features/page-interactions/types'
import type {
    RegisteredModule,
    RemoteCall,
    RpcTransport,
} from '@/features/web-extension-rpc'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type {
    MobilePageHelperContentScriptInterface,
    MobilePageHelperSidebarOpener,
} from '@/features/in-page-ui/page-helper/types'

const MAX_PAGE_CONTENT_LENGTH = MOBILE_PAGE_CONTENT_MAX_LENGTH

/**
 * Room left in a relayed message for the RPC response around an answer
 * (message type, response type, call id).
 */
const RELAY_ENVELOPE_ALLOWANCE = 64 * 1024

/**
 * The module the app's "go to annotation" request calls on the website view
 * (`createMobileSelectorScrollRequestMessage`).
 */
const APP_SCROLL_REQUEST_MODULE = 'ui'

/** UI events the page sends to the sidebar view, which handles them. */
const OUTGOING_UI_EVENT_TYPES = new Set<ExtUIEvent['type']>([
    'sidebarOpen',
    'selectorReferenceAddRequested',
    'dashboardSelectorNoteViewRequested',
    'annotationVisibilityModeChanged',
    'autoHighlightModeChanged',
])

/** UI events of the sidebar view that the page acts on. */
const INCOMING_UI_EVENT_TYPES = new Set<ExtUIEvent['type']>([
    'rerenderHighlights',
    'scrollToHighlight',
    'annotationVisibilityModeChanged',
])

/**
 * The state the page sends back: its own highlights and notes, which the
 * sidebar view merges for this page only.
 */
const OUTGOING_STATE_KEYS = [
    'contentEntities',
    'referencesByContentEntityId',
] as const

/** State of the page chrome pushed from the trusted sidebar view. */
export interface MobilePageHelperChromeState {
    /** Title known to the app or saved library entity, or null when none. */
    title?: string | null
    /** Authoritative saved state of the current page, or null when unresolved. */
    isSaved?: boolean | null
}

/** The page tools stage: the global UI logic with its page services. */
export interface MobilePageHelperTools {
    globalLogic: ContentScriptGlobalUILogic
}

export interface MobilePageHelperHost {
    /**
     * Connects the page tools once they are running: state the sidebar view
     * pushed so far is applied, and UI events start to flow both ways.
     */
    attachPageTools(tools: MobilePageHelperTools): () => void
    /** Resolves once the page tools applied the first pushed state. */
    firstStateApplied: Promise<void>
    cleanup(): void
}

/**
 * The page helper's side of the bridge to the sidebar view, over the app's
 * relay. The core stage installs it at once, so the sidebar view can push
 * state and ask for page content before the page tools have loaded: pushed
 * state waits for them, and content requests are answered once they run.
 */
export function installMobilePageHelperHost(params: {
    transport: RpcTransport
    sidebar: MobilePageHelperSidebarOpener
    reportError(error: unknown, context: string): void
    onChromeStateUpdate?: (state: MobilePageHelperChromeState) => void
}): MobilePageHelperHost {
    const { transport, sidebar, reportError, onChromeStateUpdate } = params
    let tools: MobilePageHelperTools | null = null
    let resolveTools: (tools: MobilePageHelperTools) => void = () => {}
    const toolsReady = new Promise<MobilePageHelperTools>((resolve) => {
        resolveTools = resolve
    })
    let resolveFirstState: () => void = () => {}
    const firstStateApplied = new Promise<void>((resolve) => {
        resolveFirstState = resolve
    })
    let pendingStateUpdate: ViewerContentBridgeStateUpdate | null = null
    let isApplyingSidebarState = false
    let isRelayingSidebarEvent = false

    const applySidebarState = (
        globalLogic: ContentScriptGlobalUILogic,
        update: ViewerContentBridgeStateUpdate,
    ): void => {
        isApplyingSidebarState = true
        try {
            applyViewerContentBridgeStateUpdate({ globalLogic, update })
        } finally {
            isApplyingSidebarState = false
        }
        if ('contentEntities' in update || 'currentContentEntity' in update) {
            globalLogic.events.emitDetached({ type: 'rerenderHighlights' })
        }
        resolveFirstState()
    }
    const receiveSidebarState = (update: unknown): void => {
        if (!isPlainObject(update)) {
            return
        }
        const { pageTitle, ...restUpdate } = update
        const hasPageTitle = 'pageTitle' in update
        let isSaved: boolean | null | undefined
        if (restUpdate.currentContentEntity === null) {
            isSaved = null
        } else if (
            typeof restUpdate.currentContentEntity === 'string' &&
            isPlainObject(restUpdate.contentEntities)
        ) {
            const pageEntity =
                restUpdate.contentEntities[restUpdate.currentContentEntity]
            if (isPlainObject(pageEntity)) {
                isSaved = pageEntity.unsaved !== true
            }
        }
        if (hasPageTitle || isSaved !== undefined) {
            const normalizedTitle =
                typeof pageTitle === 'string' && pageTitle.trim().length > 0
                    ? pageTitle.trim()
                    : null
            onChromeStateUpdate?.({
                ...(hasPageTitle ? { title: normalizedTitle } : {}),
                ...(isSaved !== undefined ? { isSaved } : {}),
            })
        }
        const stateUpdate = restUpdate as ViewerContentBridgeStateUpdate
        if (tools) {
            applySidebarState(tools.globalLogic, stateUpdate)
            return
        }
        pendingStateUpdate = mergeStateUpdates(pendingStateUpdate, stateUpdate)
    }

    // Check all three data replies against the relay limit. Trim extracted
    // text and HTML to the sidebar's limit. Remove oversized HTML from save
    // requests. Check page metadata as returned.
    const contentScript: MobilePageHelperContentScriptInterface = {
        getCurrentPageData: async () =>
            assertFitsRelay(
                'getCurrentPageData',
                await (
                    await toolsReady
                ).globalLogic.pageHelperContentScript.getCurrentPageData(),
            ),
        extractPageContent: async () =>
            assertFitsRelay(
                'extractPageContent',
                trimPageContent(
                    await (
                        await toolsReady
                    ).globalLogic.pageHelperContentScript.extractPageContent(),
                ),
            ),
        getCurrentPageSaveRequest: async () =>
            assertFitsRelay(
                'getCurrentPageSaveRequest',
                withoutOversizedHtml(
                    await (
                        await toolsReady
                    ).globalLogic.pageHelperContentScript.getCurrentPageSaveRequest(),
                ),
            ),
        anchorAndScrollToSelector: async (options) => {
            const { globalLogic } = await toolsReady
            // The highlights come with the sidebar view's first state push.
            await firstStateApplied
            await globalLogic.pageHelperContentScript.anchorAndScrollToSelector(
                options,
            )
        },
    }
    transport.register(
        PAGE_HELPER_CONTENT_SCRIPT_MODULE,
        toRegisteredModule(contentScript),
    )
    transport.register(
        APP_SCROLL_REQUEST_MODULE,
        toRegisteredModule({
            anchorAndScrollToSelector: contentScript.anchorAndScrollToSelector,
        }),
    )
    transport.register(
        VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
        toRegisteredModule({
            [VIEWER_CONTENT_BRIDGE_APPLY_PARENT_STATE_METHOD]: async (
                update: unknown,
            ) => {
                receiveSidebarState(update)
            },
        }),
    )
    const unsubscribeStateUpdates = transport.on(
        VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
        VIEWER_CONTENT_BRIDGE_PARENT_STATE_UPDATE_EVENT,
        receiveSidebarState,
    )

    const emitToSidebar = (
        moduleName: string,
        eventName: string,
        payload: unknown,
    ): void => {
        // The transport serializes at once; a payload that does not
        // serialize throws here instead of in the relay.
        try {
            void transport.emit(moduleName, eventName, [payload])
        } catch (error) {
            reportError(error, `mobile-page-helper:emit-${eventName}`)
        }
    }

    return {
        firstStateApplied,
        attachPageTools: (nextTools) => {
            const { globalLogic } = nextTools
            tools = nextTools
            if (pendingStateUpdate) {
                const update = pendingStateUpdate
                pendingStateUpdate = null
                applySidebarState(globalLogic, update)
            }
            resolveTools(nextTools)

            const unsubscribeOutgoingEvents = globalLogic.events.listen(
                (event) => {
                    if (
                        isRelayingSidebarEvent ||
                        !OUTGOING_UI_EVENT_TYPES.has(event.type)
                    ) {
                        return
                    }
                    emitToSidebar(
                        PAGE_HELPER_CONTENT_SCRIPT_MODULE,
                        'event',
                        event,
                    )
                    const intent = getOpenSidebarIntent(event)
                    if (intent) {
                        sidebar.openSidebar(intent.action, intent.selectorId)
                    }
                },
            )
            const unsubscribeIncomingEvents = transport.on(
                PAGE_HELPER_CONTENT_SCRIPT_MODULE,
                'event',
                (event) => {
                    if (
                        !isPlainObject(event) ||
                        !INCOMING_UI_EVENT_TYPES.has(
                            event.type as ExtUIEvent['type'],
                        )
                    ) {
                        return
                    }
                    isRelayingSidebarEvent = true
                    try {
                        globalLogic.events.emitDetached(event as ExtUIEvent)
                    } finally {
                        isRelayingSidebarEvent = false
                    }
                },
            )
            let previousState = globalLogic.state
            const unsubscribeOutgoingState = globalLogic.subscribe(() => {
                const nextState = globalLogic.state
                const changedKeys = OUTGOING_STATE_KEYS.filter(
                    (key) => !Object.is(previousState[key], nextState[key]),
                )
                previousState = nextState
                if (isApplyingSidebarState || changedKeys.length === 0) {
                    return
                }
                emitToSidebar(
                    VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
                    VIEWER_CONTENT_BRIDGE_FRAME_STATE_UPDATE_EVENT,
                    Object.fromEntries(
                        changedKeys.map((key) => [key, nextState[key]]),
                    ),
                )
            })
            return () => {
                unsubscribeOutgoingEvents()
                unsubscribeIncomingEvents()
                unsubscribeOutgoingState()
            }
        },
        cleanup: () => {
            unsubscribeStateUpdates()
            transport.unregister(PAGE_HELPER_CONTENT_SCRIPT_MODULE)
            transport.unregister(APP_SCROLL_REQUEST_MODULE)
            transport.unregister(VIEWER_CONTENT_BRIDGE_SYNC_MODULE)
        },
    }
}

/** Page HTML and text cut to the length the sidebar view takes. */
function trimPageContent(content: PageContent): PageContent {
    return {
        cleanedHtml: content.cleanedHtml.slice(0, MAX_PAGE_CONTENT_LENGTH),
        innerText: content.innerText.slice(0, MAX_PAGE_CONTENT_LENGTH),
    }
}

/**
 * A save request without HTML longer than the sidebar view takes. Cut HTML
 * would save an incomplete page, so the server fetches the page instead.
 */
function withoutOversizedHtml(
    request: Awaited<
        ReturnType<
            MobilePageHelperContentScriptInterface['getCurrentPageSaveRequest']
        >
    >,
): typeof request {
    const html = (request.data as { html?: unknown }).html
    if (typeof html !== 'string' || html.length <= MAX_PAGE_CONTENT_LENGTH) {
        return request
    }
    const { html: _oversizedHtml, ...data } =
        request.data as typeof request.data & { html: string }
    return { data }
}

/** Rejects an answer the app would drop for its size. */
function assertFitsRelay<Answer>(method: string, answer: Answer): Answer {
    const length = JSON.stringify(answer)?.length ?? 0
    if (
        length >
        MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH - RELAY_ENVELOPE_ALLOWANCE
    ) {
        throw new Error(
            `The page's ${method} answer is ${length} characters long, more than the app relays`,
        )
    }
    return answer
}

function getOpenSidebarIntent(
    event: ExtUIEvent,
): { action: MobileSidebarDrawerAction; selectorId?: string } | null {
    if (event.type === 'dashboardSelectorNoteViewRequested') {
        return { action: 'showNotes', selectorId: event.selectorId }
    }
    if (event.type === 'selectorReferenceAddRequested') {
        return { action: 'showNotes' }
    }
    if (event.type !== 'sidebarOpen') {
        return null
    }
    if (event.route === 'notes' || event.tab === 'notes') {
        return { action: 'showNotes' }
    }
    if (
        event.route === 'agent-chat' ||
        event.tab === 'summarize' ||
        event.tab === 'agent-chat' ||
        event.tab === 'ask-search' ||
        event.queryMode === 'ask'
    ) {
        return { action: 'askAi' }
    }
    if (event.route === 'search' || event.tab === 'search') {
        return { action: 'search' }
    }
    if (
        event.route === 'settings' ||
        event.tab === 'settings' ||
        event.tab === 'help'
    ) {
        return { action: 'menu' }
    }
    return { action: 'open' }
}

function mergeStateUpdates(
    previous: ViewerContentBridgeStateUpdate | null,
    next: ViewerContentBridgeStateUpdate,
): ViewerContentBridgeStateUpdate {
    if (!previous) {
        return next
    }
    let pluginStates = previous.pluginStates
    for (const [key, pluginState] of Object.entries(next.pluginStates ?? {})) {
        pluginStates = {
            ...pluginStates,
            [key]: {
                ...pluginStates?.[key as keyof typeof pluginStates],
                ...pluginState,
            },
        }
    }
    return {
        ...previous,
        ...next,
        ...(pluginStates ? { pluginStates } : {}),
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value == null || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

/** The transport calls each method with the request's arguments. */
function toRegisteredModule<
    Methods extends {
        [Name in keyof Methods]: (...args: never[]) => Promise<unknown>
    },
>(methods: Methods): RegisteredModule {
    return methods as unknown as Record<
        string,
        (...args: unknown[]) => RemoteCall<unknown>
    >
}
