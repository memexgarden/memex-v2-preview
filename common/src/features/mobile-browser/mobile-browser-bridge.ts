import { parseMobileNativeFetchMessage } from './native-fetch-parser'
import { parseMobileNativeWebSocketRequest } from './native-websocket'
import {
    MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
    MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
    MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
    MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
    MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
    MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
    MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
    MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
    MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
    MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
    MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
    isMobileSidebarDrawerAction,
    MOBILE_SIDEBAR_DRAWER_REQUEST_MESSAGE_TYPE,
    MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
    MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE,
    MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
    MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
    MOBILE_WEBVIEW_READY_MESSAGE_TYPE,
    type MobileWebViewReadySurface,
    type MobileRpcRequest,
    type MobileRpcResponse,
    type MobileRpcEvent,
    type MobileVibrationPattern,
    type MobileHotkeyDiagnosticStage,
    type MobileHotkeyDiagnosticMessage,
    type MobileBrowserBridgeMessage,
    type MobileContentScriptRpcEventMessage,
    type MobileContentScriptRpcRequestMessage,
    type MobileContentScriptRpcResponseMessage,
} from './mobile-browser-messages'
import {
    MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD,
    MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
    MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
    MOBILE_SIDEBAR_READY_MESSAGE_TYPE,
    type MobilePageHelperOpenSidebarMessage,
    type MobileSidebarPanelMessage,
} from './page-bridge-protocol'
export * from './mobile-browser-messages'

export interface MobileSidebarReadyMessage {
    type: typeof MOBILE_SIDEBAR_READY_MESSAGE_TYPE
}

/** The page-bridge messages the app receives from the page helper or the sidebar view. */
export type MobilePageBridgeMessage =
    | MobilePageHelperOpenSidebarMessage
    | MobileSidebarPanelMessage
    | MobileSidebarReadyMessage

/**
 * A relayed RPC message bound to the website view document it belongs to,
 * under `MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD`.
 */
export type MobileDocumentBoundMessage<T> = T & {
    [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]?: string
}

/** The document key a relayed message names, or null without one. */
export function getMobilePageBridgeDocumentKey(message: object): string | null {
    const documentKey: unknown = Reflect.get(
        message,
        MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD,
    )
    return typeof documentKey === 'string' && documentKey.length > 0
        ? documentKey
        : null
}

function withDocumentKey<T extends object>(
    message: T,
    documentKey: unknown,
): MobileDocumentBoundMessage<T> {
    return typeof documentKey === 'string' && documentKey.length > 0
        ? { ...message, [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: documentKey }
        : message
}

/** The most chunk ids one page helper chunk request may name. */
const MOBILE_SIDEBAR_CHUNKS_REQUEST_MAX_IDS = 256

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0
}

function isOptionalString(value: unknown): value is string | undefined {
    return value == null || typeof value === 'string'
}

function isMobileHotkeyDiagnosticStage(
    value: unknown,
): value is MobileHotkeyDiagnosticStage {
    return (
        value === 'service-initialized' ||
        value === 'service-cleaned-up' ||
        value === 'binding-queued' ||
        value === 'binding-registered' ||
        value === 'shortcut-triggered' ||
        value === 'shortcut-emitted' ||
        value === 'tooltip-initialize-called' ||
        value === 'tooltip-initialized' ||
        value === 'tooltip-cleanup-called' ||
        value === 'tooltip-cleaned-up' ||
        value === 'tooltip-event-received' ||
        value === 'highlight-create-started' ||
        value === 'highlight-create-rejected' ||
        value === 'highlight-selector-created' ||
        value === 'annotation-save-started' ||
        value === 'annotation-save-completed'
    )
}

function isMobileHotkeyDiagnosticDetails(
    value: unknown,
): value is MobileHotkeyDiagnosticMessage['details'] {
    if (value == null) {
        return true
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
        return false
    }

    return Object.values(value).every(
        (item) =>
            item == null ||
            typeof item === 'string' ||
            typeof item === 'number' ||
            typeof item === 'boolean',
    )
}

function isRpcRequest(value: unknown): value is MobileRpcRequest {
    const request = value as Partial<MobileRpcRequest>
    return (
        request != null &&
        typeof request === 'object' &&
        request.type === 'RPC_REQUEST' &&
        typeof request.id === 'string' &&
        typeof request.moduleName === 'string' &&
        typeof request.methodName === 'string' &&
        Array.isArray(request.args)
    )
}

function isRpcResponse(value: unknown): value is MobileRpcResponse {
    const response = value as Partial<MobileRpcResponse>
    return (
        response != null &&
        typeof response === 'object' &&
        response.type === 'RPC_RESPONSE' &&
        typeof response.id === 'string'
    )
}

function isRpcEvent(value: unknown): value is MobileRpcEvent {
    const event = value as Partial<MobileRpcEvent>
    return (
        event != null &&
        typeof event === 'object' &&
        event.type === 'RPC_EVENT' &&
        typeof event.moduleName === 'string' &&
        typeof event.event === 'string' &&
        Array.isArray(event.args)
    )
}

function isMobileVibrationPattern(
    value: unknown,
): value is MobileVibrationPattern {
    if (typeof value === 'number') {
        return Number.isFinite(value) && value >= 0
    }

    return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every(
            (duration) =>
                typeof duration === 'number' &&
                Number.isFinite(duration) &&
                duration >= 0,
        )
    )
}

export function parseMobileBrowserBridgeMessage(
    rawData: string,
): MobileBrowserBridgeMessage | null {
    try {
        const parsed = JSON.parse(rawData) as {
            type?: string
            url?: unknown
            savedUrl?: unknown
            selectorId?: unknown
            requestId?: unknown
            ok?: unknown
            error?: unknown
            returnToDashboard?: unknown
            isVisible?: unknown
            altText?: unknown
            reason?: unknown
            canGoBack?: unknown
            canGoForward?: unknown
            canConsumeBack?: unknown
            hasOpenOverlay?: unknown
            command?: unknown
            pattern?: unknown
            request?: unknown
            response?: unknown
            event?: unknown
            method?: unknown
            headers?: unknown
            body?: unknown
            status?: unknown
            statusText?: unknown
            stage?: unknown
            runtimeId?: unknown
            bindingId?: unknown
            traceId?: unknown
            shortcutId?: unknown
            shortcutCombo?: unknown
            details?: unknown
            dataUri?: unknown
            kind?: unknown
            message?: unknown
            name?: unknown
            stack?: unknown
            context?: unknown
            errorClass?: unknown
            action?: unknown
            runtimeVersion?: unknown
            chunkIds?: unknown
            surface?: unknown
            documentKey?: unknown
        }

        const webSocketRequest = parseMobileNativeWebSocketRequest(parsed)
        if (webSocketRequest) return webSocketRequest

        if (parsed.type === MOBILE_WEBVIEW_READY_MESSAGE_TYPE) {
            const surface: MobileWebViewReadySurface =
                parsed.surface === 'dashboard' ||
                parsed.surface === 'auth' ||
                parsed.surface === 'app'
                    ? parsed.surface
                    : 'app'
            return {
                type: parsed.type,
                surface,
            }
        }

        if (
            parsed.type === MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE &&
            typeof parsed.url === 'string' &&
            typeof parsed.canGoBack === 'boolean' &&
            typeof parsed.canGoForward === 'boolean'
        ) {
            return {
                type: parsed.type,
                url: parsed.url,
                canGoBack: parsed.canGoBack,
                canGoForward: parsed.canGoForward,
            }
        }

        if (
            parsed.type === MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE &&
            (parsed.command === 'back' || parsed.command === 'forward')
        ) {
            return {
                type: parsed.type,
                command: parsed.command,
            }
        }

        if (parsed.type === MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE) {
            return {
                type: parsed.type,
            }
        }

        if (
            parsed.type === MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE &&
            typeof parsed.canConsumeBack === 'boolean'
        ) {
            return {
                type: parsed.type,
                canConsumeBack: parsed.canConsumeBack,
            }
        }

        if (parsed.type === MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE) {
            return {
                type: parsed.type,
            }
        }

        if (
            parsed.type === MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE &&
            typeof parsed.hasOpenOverlay === 'boolean'
        ) {
            return {
                type: parsed.type,
                hasOpenOverlay: parsed.hasOpenOverlay,
            }
        }

        if (
            parsed.type === MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE &&
            typeof parsed.url === 'string' &&
            parsed.url.length > 0
        ) {
            return {
                type: parsed.type,
                url: parsed.url,
            }
        }

        if (
            parsed.type === MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE &&
            typeof parsed.url === 'string' &&
            parsed.url.length > 0
        ) {
            return {
                type: parsed.type,
                url: parsed.url,
                savedUrl:
                    typeof parsed.savedUrl === 'string'
                        ? parsed.savedUrl
                        : undefined,
                selectorId:
                    typeof parsed.selectorId === 'string'
                        ? parsed.selectorId
                        : undefined,
                returnToDashboard:
                    typeof parsed.returnToDashboard === 'boolean'
                        ? parsed.returnToDashboard
                        : undefined,
            }
        }

        if (
            parsed.type ===
                MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE &&
            typeof parsed.isVisible === 'boolean'
        ) {
            return {
                type: parsed.type,
                isVisible: parsed.isVisible,
                reason:
                    parsed.reason === 'user-preference'
                        ? parsed.reason
                        : undefined,
            }
        }

        if (
            parsed.type === MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE &&
            typeof parsed.url === 'string' &&
            parsed.url.length > 0
        ) {
            return {
                type: parsed.type,
                url: parsed.url,
                altText:
                    typeof parsed.altText === 'string'
                        ? parsed.altText
                        : undefined,
            }
        }

        if (
            parsed.type === MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE &&
            isMobileVibrationPattern(parsed.pattern)
        ) {
            return {
                type: parsed.type,
                pattern: parsed.pattern,
            }
        }

        if (
            parsed.type === MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE &&
            typeof parsed.requestId === 'string' &&
            parsed.requestId.length > 0 &&
            typeof parsed.url === 'string' &&
            parsed.url.length > 0
        ) {
            return {
                type: parsed.type,
                requestId: parsed.requestId,
                url: parsed.url,
            }
        }

        if (
            parsed.type === MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE &&
            typeof parsed.requestId === 'string' &&
            parsed.requestId.length > 0 &&
            typeof parsed.url === 'string' &&
            parsed.url.length > 0 &&
            typeof parsed.ok === 'boolean'
        ) {
            return {
                type: parsed.type,
                requestId: parsed.requestId,
                url: parsed.url,
                ok: parsed.ok,
                error:
                    typeof parsed.error === 'string' ? parsed.error : undefined,
            }
        }

        if (
            parsed.type === MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE &&
            isRpcRequest(parsed.request)
        ) {
            return withDocumentKey<MobileContentScriptRpcRequestMessage>(
                { type: parsed.type, request: parsed.request },
                parsed.documentKey,
            )
        }

        if (
            parsed.type === MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE &&
            isRpcResponse(parsed.response)
        ) {
            return withDocumentKey<MobileContentScriptRpcResponseMessage>(
                { type: parsed.type, response: parsed.response },
                parsed.documentKey,
            )
        }

        if (
            parsed.type === MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE &&
            isRpcEvent(parsed.event)
        ) {
            return withDocumentKey<MobileContentScriptRpcEventMessage>(
                { type: parsed.type, event: parsed.event },
                parsed.documentKey,
            )
        }

        if (parsed.type === MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE) {
            return { type: parsed.type }
        }

        if (parsed.type === MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE) {
            return { type: parsed.type }
        }

        if (
            parsed.type === MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE &&
            isMobileHotkeyDiagnosticStage(parsed.stage) &&
            isNonEmptyString(parsed.runtimeId) &&
            isOptionalString(parsed.bindingId) &&
            isOptionalString(parsed.traceId) &&
            isOptionalString(parsed.shortcutId) &&
            isOptionalString(parsed.shortcutCombo) &&
            isMobileHotkeyDiagnosticDetails(parsed.details)
        ) {
            return {
                type: parsed.type,
                stage: parsed.stage,
                runtimeId: parsed.runtimeId,
                bindingId:
                    typeof parsed.bindingId === 'string'
                        ? parsed.bindingId
                        : undefined,
                traceId:
                    typeof parsed.traceId === 'string'
                        ? parsed.traceId
                        : undefined,
                shortcutId:
                    typeof parsed.shortcutId === 'string'
                        ? parsed.shortcutId
                        : undefined,
                shortcutCombo:
                    typeof parsed.shortcutCombo === 'string'
                        ? parsed.shortcutCombo
                        : undefined,
                details: parsed.details,
            }
        }

        if (
            parsed.type === MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE &&
            typeof parsed.error === 'string' &&
            parsed.error.length > 0
        ) {
            return { type: parsed.type, error: parsed.error }
        }

        if (
            parsed.type === MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE &&
            (parsed.kind === 'error' || parsed.kind === 'message') &&
            isNonEmptyString(parsed.message) &&
            isOptionalString(parsed.name) &&
            isOptionalString(parsed.stack) &&
            isOptionalString(parsed.context) &&
            (parsed.errorClass == null ||
                parsed.errorClass === 'red' ||
                parsed.errorClass === 'yellow' ||
                parsed.errorClass === 'green')
        ) {
            return {
                type: parsed.type,
                kind: parsed.kind,
                message: parsed.message,
                name: parsed.name,
                stack: parsed.stack,
                context: parsed.context,
                errorClass: parsed.errorClass ?? undefined,
            }
        }

        if (
            parsed.type === MOBILE_SIDEBAR_DRAWER_REQUEST_MESSAGE_TYPE &&
            isMobileSidebarDrawerAction(parsed.action) &&
            isOptionalString(parsed.runtimeVersion)
        ) {
            return {
                type: parsed.type,
                action: parsed.action,
                runtimeVersion: parsed.runtimeVersion,
            }
        }

        if (
            parsed.type === MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE &&
            isNonEmptyString(parsed.requestId) &&
            isOptionalString(parsed.runtimeVersion) &&
            Array.isArray(parsed.chunkIds) &&
            parsed.chunkIds.length > 0 &&
            parsed.chunkIds.length <= MOBILE_SIDEBAR_CHUNKS_REQUEST_MAX_IDS &&
            parsed.chunkIds.every(isNonEmptyString)
        ) {
            return {
                type: parsed.type,
                requestId: parsed.requestId,
                runtimeVersion: parsed.runtimeVersion,
                // Each chunk once, in the order first asked for.
                chunkIds: Array.from(new Set(parsed.chunkIds)),
            }
        }

        const nativeFetchMessage = parseMobileNativeFetchMessage(parsed)
        if (nativeFetchMessage) {
            return nativeFetchMessage
        }
    } catch {
        return null
    }

    return null
}

export function parseMobilePageBridgeMessage(
    rawData: string,
): MobilePageBridgeMessage | null {
    try {
        const parsed = JSON.parse(rawData) as {
            type?: unknown
            action?: unknown
            selectorId?: unknown
            triggerViewportY?: unknown
            request?: unknown
            layout?: unknown
            sideWidthPx?: unknown
        }
        if (parsed == null || typeof parsed !== 'object') {
            return null
        }
        if (
            parsed.type === MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE &&
            isMobileSidebarDrawerAction(parsed.action) &&
            isOptionalString(parsed.selectorId)
        ) {
            return {
                type: parsed.type,
                action: parsed.action,
                selectorId: parsed.selectorId ?? undefined,
                triggerViewportY:
                    typeof parsed.triggerViewportY === 'number' &&
                    Number.isFinite(parsed.triggerViewportY)
                        ? parsed.triggerViewportY
                        : undefined,
            }
        }
        if (
            parsed.type === MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE &&
            (parsed.request === 'open' || parsed.request === 'close') &&
            (parsed.layout === 'overlay' || parsed.layout === 'side') &&
            (parsed.sideWidthPx == null ||
                (typeof parsed.sideWidthPx === 'number' &&
                    Number.isFinite(parsed.sideWidthPx) &&
                    parsed.sideWidthPx > 0))
        ) {
            return {
                type: parsed.type,
                request: parsed.request,
                layout: parsed.layout,
                sideWidthPx:
                    typeof parsed.sideWidthPx === 'number'
                        ? parsed.sideWidthPx
                        : undefined,
            }
        }
        if (parsed.type === MOBILE_SIDEBAR_READY_MESSAGE_TYPE) {
            return { type: parsed.type }
        }
    } catch {
        return null
    }
    return null
}
