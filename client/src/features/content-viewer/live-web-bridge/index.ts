import type { RpcTransport } from '@/features/web-extension-rpc'
import { PostMessageRpcTransport } from '@/features/web-extension-rpc/transports/post-message'
import type { ExtGlobalUIState } from '@/features/global-ui-state/types'
import type {
    ViewerBridgePluginStates,
    ViewerContentBridgeStateUpdate,
} from '../types'
export type { ViewerContentBridgeStateUpdate } from '../types'
import { applyThemeModeToTarget } from '@/features/ui-theme/mode'

/**
 * Transport and message names of the bridge between the web viewer (parent)
 * and its opaque sandboxed content iframe (live proxy or saved web copy).
 * Both run in an opaque origin without `allow-same-origin` and are treated
 * as untrusted: the parent serves only the scoped page-helper modules and
 * filtered state and UI events (`backends/web/live-page-bridge.ts`), and the
 * frame runs the page helper (`in-page-ui/page-helper`), as in the mobile
 * in-app browser.
 */
export const VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL =
    '__memexViewerContentBridgeConfig'
export const VIEWER_CONTENT_RUNTIME_PATH = '/viewer-content-runtime.js'
export const VIEWER_SOURCE_URL_META_NAME = 'memex-source-url'
export const VIEWER_CONTENT_BRIDGE_MESSAGE_SOURCE =
    'memex-viewer-content-bridge'
export const VIEWER_CONTENT_BRIDGE_READY_MESSAGE_TYPE =
    'memex:viewer-content-bridge-ready'
/**
 * The frame's document is going away (`pagehide`). The parent then stops
 * serving the frame: a document the frame navigates to is not the page the
 * viewer opened.
 */
export const VIEWER_CONTENT_BRIDGE_LEAVING_MESSAGE_TYPE =
    'memex:viewer-content-bridge-leaving'
export const VIEWER_CONTENT_BRIDGE_SYNC_MODULE = 'viewer-content-bridge-sync'
export const VIEWER_CONTENT_BRIDGE_FRAME_STATE_UPDATE_EVENT = 'frameStateUpdate'
export const VIEWER_CONTENT_BRIDGE_PARENT_STATE_UPDATE_EVENT =
    'parentStateUpdate'
export const VIEWER_CONTENT_BRIDGE_APPLY_PARENT_STATE_METHOD =
    'applyParentStateUpdate'
/** Frame -> parent: an error report of the frame's runtime (untrusted). */
export const VIEWER_CONTENT_BRIDGE_FRAME_ERROR_EVENT = 'frameError'

export type ViewerContentBridgeConfig = {
    frameId: string
    sourceUrl: string
    parentOrigin: string
    debug?: boolean
    /**
     * When true (saved web copies that carry Memex document styles), pushed
     * `colorTheme` updates also apply the light/dark mode to the iframe's
     * document element.
     */
    applyDocumentTheme?: boolean
}

export type ViewerContentBridgeReadyMessage = {
    source: typeof VIEWER_CONTENT_BRIDGE_MESSAGE_SOURCE
    type: typeof VIEWER_CONTENT_BRIDGE_READY_MESSAGE_TYPE
    frameId: string
    sourceUrl: string
}

type ViewerContentBridgeLeavingMessage = {
    source: typeof VIEWER_CONTENT_BRIDGE_MESSAGE_SOURCE
    type: typeof VIEWER_CONTENT_BRIDGE_LEAVING_MESSAGE_TYPE
    frameId: string
}

/** What the frame reports of an error: text only. */
export type ViewerContentBridgeFrameErrorReport = {
    message: string
    context?: string
}

type BridgeStateTarget<State extends ExtGlobalUIState = ExtGlobalUIState> = {
    state: Readonly<State>
    applyViewerBridgeState(state: Partial<State>): void
    applyViewerBridgePluginState(update: ViewerBridgePluginStates): void
}

export type ViewerContentParentBridge = {
    /** Resolves once, when the frame's first document says it listens. */
    waitUntilReady: Promise<ViewerContentBridgeReadyMessage>
    /** Resolves when the frame's document says it goes away. */
    waitUntilLeaving: Promise<void>
    transport: PostMessageRpcTransport
    destroy(): void
}

export type ViewerContentFrameBridgeTransport = {
    config: ViewerContentBridgeConfig
    transport: RpcTransport
    postReady(): void
    postLeaving(): void
    destroy(): void
}

function isObject(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object'
}

function hasStateUpdateKeys(update: Record<string, unknown>): boolean {
    return Object.keys(update).length > 0
}

function shouldApplyBridgeDocumentTheme(): boolean {
    if (typeof document === 'undefined') {
        return false
    }
    const config = (
        globalThis as typeof globalThis & {
            [VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL]?: ViewerContentBridgeConfig
        }
    )[VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL]
    return config?.applyDocumentTheme === true
}

export function applyViewerContentBridgeStateUpdate<
    State extends ExtGlobalUIState = ExtGlobalUIState,
>(params: {
    globalLogic: BridgeStateTarget<State>
    update: ViewerContentBridgeStateUpdate
}): void {
    if (hasStateUpdateKeys(params.update)) {
        const { pluginStates, ...state } = params.update
        params.globalLogic.applyViewerBridgeState(state as Partial<State>)
        if (pluginStates) {
            params.globalLogic.applyViewerBridgePluginState(pluginStates)
        }
        if (
            (state.colorTheme === 'light' || state.colorTheme === 'dark') &&
            shouldApplyBridgeDocumentTheme()
        ) {
            applyThemeModeToTarget(state.colorTheme, document)
        }
    }
}

export function isViewerContentBridgeReadyMessage(
    value: unknown,
): value is ViewerContentBridgeReadyMessage {
    return (
        isObject(value) &&
        value.source === VIEWER_CONTENT_BRIDGE_MESSAGE_SOURCE &&
        value.type === VIEWER_CONTENT_BRIDGE_READY_MESSAGE_TYPE &&
        typeof value.frameId === 'string' &&
        typeof value.sourceUrl === 'string'
    )
}

function isViewerContentBridgeLeavingMessage(
    value: unknown,
): value is ViewerContentBridgeLeavingMessage {
    return (
        isObject(value) &&
        value.source === VIEWER_CONTENT_BRIDGE_MESSAGE_SOURCE &&
        value.type === VIEWER_CONTENT_BRIDGE_LEAVING_MESSAGE_TYPE &&
        typeof value.frameId === 'string'
    )
}

function assertValidBridgeConfig(
    config: ViewerContentBridgeConfig,
): ViewerContentBridgeConfig {
    if (!config.frameId.trim()) {
        throw new Error('Viewer content bridge frameId is required')
    }
    if (!config.sourceUrl.trim()) {
        throw new Error('Viewer content bridge sourceUrl is required')
    }
    try {
        if (!new URL(config.sourceUrl).href) {
            throw new Error()
        }
    } catch {
        throw new Error(
            'Viewer content bridge sourceUrl must be an absolute URL',
        )
    }
    try {
        const parentOrigin = new URL(config.parentOrigin).origin
        if (parentOrigin !== config.parentOrigin.replace(/\/$/, '')) {
            throw new Error()
        }
    } catch {
        throw new Error('Viewer content bridge parentOrigin must be an origin')
    }

    return config
}

const VIEWER_FRAME_MESSAGE_ORIGIN = 'null'

/**
 * The parent's transport to the live proxy iframe. It accepts messages only
 * from this opaque sandbox's window, with the matching frame ID. It
 * registers nothing: the caller serves the frame its scoped modules.
 */
export function createViewerContentParentBridge(params: {
    iframe: HTMLIFrameElement
    frameId: string
    parentWindow?: Window
}): ViewerContentParentBridge {
    const parentWindow = params.parentWindow ?? window
    const targetWindow = params.iframe.contentWindow
    if (!targetWindow) {
        throw new Error('Viewer content iframe window is not available')
    }

    const transport = new PostMessageRpcTransport({
        sourceWindow: parentWindow,
        targetWindow,
        // Opaque sandboxed documents require a wildcard destination.
        targetOrigin: '*',
        expectedMessageOrigin: VIEWER_FRAME_MESSAGE_ORIGIN,
        messageScope: {
            source: VIEWER_CONTENT_BRIDGE_MESSAGE_SOURCE,
            frameId: params.frameId,
        },
    })

    let resolveReady: (
        message: ViewerContentBridgeReadyMessage,
    ) => void = () => {}
    let resolveLeaving: () => void = () => {}
    const waitUntilReady = new Promise<ViewerContentBridgeReadyMessage>(
        (resolve) => {
            resolveReady = resolve
        },
    )
    const waitUntilLeaving = new Promise<void>((resolve) => {
        resolveLeaving = resolve
    })
    const listener = (event: MessageEvent) => {
        if (
            event.source !== targetWindow ||
            event.origin !== VIEWER_FRAME_MESSAGE_ORIGIN ||
            !isObject(event.data) ||
            event.data.frameId !== params.frameId
        ) {
            return
        }
        if (isViewerContentBridgeReadyMessage(event.data)) {
            resolveReady(event.data)
        } else if (isViewerContentBridgeLeavingMessage(event.data)) {
            resolveLeaving()
        }
    }
    parentWindow.addEventListener('message', listener)

    return {
        waitUntilReady,
        waitUntilLeaving,
        transport,
        destroy: () => {
            parentWindow.removeEventListener('message', listener)
            transport.destroy()
        },
    }
}

export function createViewerContentFrameBridgeTransport(params: {
    config: ViewerContentBridgeConfig
    sourceWindow?: Window
    parentWindow?: Window
}): ViewerContentFrameBridgeTransport {
    const config = assertValidBridgeConfig(params.config)
    const sourceWindow = params.sourceWindow ?? window
    const parentWindow = params.parentWindow ?? sourceWindow.parent
    const transport = new PostMessageRpcTransport({
        sourceWindow,
        targetWindow: parentWindow,
        targetOrigin: config.parentOrigin,
        messageScope: {
            source: VIEWER_CONTENT_BRIDGE_MESSAGE_SOURCE,
            frameId: config.frameId,
        },
    })

    return {
        config,
        transport,
        postReady: () => {
            parentWindow.postMessage(
                {
                    source: VIEWER_CONTENT_BRIDGE_MESSAGE_SOURCE,
                    type: VIEWER_CONTENT_BRIDGE_READY_MESSAGE_TYPE,
                    frameId: config.frameId,
                    sourceUrl: config.sourceUrl,
                } satisfies ViewerContentBridgeReadyMessage,
                config.parentOrigin,
            )
        },
        postLeaving: () => {
            parentWindow.postMessage(
                {
                    source: VIEWER_CONTENT_BRIDGE_MESSAGE_SOURCE,
                    type: VIEWER_CONTENT_BRIDGE_LEAVING_MESSAGE_TYPE,
                    frameId: config.frameId,
                } satisfies ViewerContentBridgeLeavingMessage,
                config.parentOrigin,
            )
        },
        destroy: () => {
            transport.destroy()
        },
    }
}
