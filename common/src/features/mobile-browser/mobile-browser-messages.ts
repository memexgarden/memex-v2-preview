import type { MobileRpcRequest, MobileRpcResponse } from './types'

export type { MobileRpcRequest, MobileRpcResponse } from './types'

import {
    type MobileNativeWebSocketRequest,
    type MobileNativeWebSocketEvent,
} from './native-websocket'
import {
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    MOBILE_NATIVE_FETCH_REQUEST_MESSAGE_TYPE,
    MOBILE_NATIVE_FETCH_RESPONSE_MESSAGE_TYPE,
    MOBILE_NATIVE_ASSET_FETCH_REQUEST_MESSAGE_TYPE,
    MOBILE_NATIVE_ASSET_FETCH_RESPONSE_MESSAGE_TYPE,
} from './mobile-native-fetch-messages'

import {
    MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
    MOBILE_SIDEBAR_DRAWER_ACTIONS,
    type MobileBrowserOpenUrlMessage,
    type MobileSidebarDrawerAction,
} from './types'

export {
    MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
    MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
    MOBILE_SIDEBAR_DRAWER_ACTIONS,
    type MobileBrowserOpenUrlMessage,
    type MobileSidebarDrawerAction,
} from './types'

export const MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE =
    'MEMEX_MOBILE_BROWSER_NAVIGATION_STATE'
export const MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE =
    'MEMEX_MOBILE_BROWSER_NAVIGATION_COMMAND'
export const MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_DASHBOARD_BACK_REQUEST'
export const MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE =
    'MEMEX_MOBILE_DASHBOARD_BACK_STATE'
export const MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_OVERLAY_BACK_REQUEST'
export const MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE =
    'MEMEX_MOBILE_OVERLAY_BACK_STATE'
export const MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE =
    'MEMEX_MOBILE_BROWSER_OPEN_EXTERNAL_URL'
export const MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_IMAGE_FULLSCREEN_REQUEST'
export const MOBILE_BROWSER_ACTION_SIDEBAR_WIDTH_PX = 45
export const MOBILE_BROWSER_HEADER_HEIGHT_PX = 49
export const MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_VIBRATION_REQUEST'
export const MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_CONTENT_SCRIPT_RPC_REQUEST'
export const MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE =
    'MEMEX_MOBILE_CONTENT_SCRIPT_RPC_RESPONSE'
export const MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE =
    'MEMEX_MOBILE_CONTENT_SCRIPT_RPC_EVENT'
export const MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE =
    'MEMEX_MOBILE_CONTENT_SCRIPT_BRIDGE_READY'
export const MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE =
    'MEMEX_MOBILE_CONTENT_SCRIPT_UI_READY'
export const MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE =
    'MEMEX_MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR'
// A non-fatal error the runtime caught, for the app's own error reporting.
// Unlike the bridge error, it says nothing about whether the runtime booted.
export const MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE =
    'MEMEX_MOBILE_CONTENT_SCRIPT_ERROR_REPORT'
// Legacy drawer request. The native shell opens the separate sidebar view
// through MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE.
export const MOBILE_SIDEBAR_DRAWER_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_SIDEBAR_DRAWER_REQUEST'
export function isMobileSidebarDrawerAction(
    value: unknown,
): value is MobileSidebarDrawerAction {
    return (MOBILE_SIDEBAR_DRAWER_ACTIONS as readonly unknown[]).includes(value)
}
// The drawer stage's chunk registry asks the app to inject lazy chunks. The
// app answers by injecting them and calling the registry's `completeRequest`,
// or `failRequest` when it cannot load them.
export const MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_SIDEBAR_CHUNKS_REQUEST'
export const MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE =
    'MEMEX_MOBILE_HOTKEY_DIAGNOSTIC'
export const MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE =
    'MEMEX_MOBILE_SHELL_COLOR_THEME_SYNC'
export {
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    MOBILE_NATIVE_FETCH_REQUEST_MESSAGE_TYPE,
    MOBILE_NATIVE_FETCH_RESPONSE_MESSAGE_TYPE,
    MOBILE_NATIVE_ASSET_FETCH_REQUEST_MESSAGE_TYPE,
    MOBILE_NATIVE_ASSET_FETCH_RESPONSE_MESSAGE_TYPE,
}
export const MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE =
    'MEMEX_MOBILE_SAVE_URL_REQUEST'
export const MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE =
    'MEMEX_MOBILE_SAVE_URL_RESULT'
export const MOBILE_WEBVIEW_READY_MESSAGE_TYPE = 'MEMEX_MOBILE_WEBVIEW_READY'
export const MOBILE_SHELL_RPC_MODULE_NAME = 'mobileShell'
export const MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT = 'colorThemeChanged'

export interface MobileRpcEvent {
    type: 'RPC_EVENT'
    moduleName: string
    event: string
    args: unknown[]
}

export interface MobileShellColorThemeChangedPayload {
    colorTheme: 'light' | 'dark'
    colorThemePreference?: 'light' | 'dark' | 'system'
}

export interface MobileShellColorThemeSyncMessage {
    type: typeof MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE
    colorTheme: 'light' | 'dark'
    colorThemePreference: 'system'
}

export interface MobileBrowserNavigationStateMessage {
    type: typeof MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE
    url: string
    canGoBack: boolean
    canGoForward: boolean
}

export interface MobileBrowserNavigationCommandMessage {
    type: typeof MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE
    command: 'back' | 'forward'
}

export interface MobileDashboardBackRequestMessage {
    type: typeof MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE
}

export interface MobileDashboardBackStateMessage {
    type: typeof MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE
    canConsumeBack: boolean
}

/** Native asks the page to close its topmost overlay, as Escape does. */
export interface MobileOverlayBackRequestMessage {
    type: typeof MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE
}

/** The page tells native whether it has an overlay that back should close. */
export interface MobileOverlayBackStateMessage {
    type: typeof MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE
    hasOpenOverlay: boolean
}

export interface MobileBrowserOpenExternalUrlMessage {
    type: typeof MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE
    url: string
}

export interface MobileBrowserActionSidebarVisibilityMessage {
    type: typeof MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE
    isVisible: boolean
    reason?: 'user-preference'
}

export interface MobileImageFullscreenRequestMessage {
    type: typeof MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE
    url: string
    altText?: string
}

export type MobileVibrationPattern = number | number[]

export interface MobileVibrationRequestMessage {
    type: typeof MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE
    pattern: MobileVibrationPattern
}

export interface MobileSaveUrlRequestMessage {
    type: typeof MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE
    requestId: string
    url: string
}

export interface MobileSaveUrlResultMessage {
    type: typeof MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE
    requestId: string
    url: string
    ok: boolean
    error?: string
}

export interface MobileContentScriptRpcRequestMessage {
    type: typeof MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE
    request: MobileRpcRequest
}

export interface MobileContentScriptRpcResponseMessage {
    type: typeof MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE
    response: MobileRpcResponse
}

export interface MobileContentScriptRpcEventMessage {
    type: typeof MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE
    event: MobileRpcEvent
}

export interface MobileContentScriptBridgeReadyMessage {
    type: typeof MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE
}

export interface MobileContentScriptUiReadyMessage {
    type: typeof MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE
}

export interface MobileContentScriptBridgeErrorMessage {
    type: typeof MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE
    error: string
}

export interface MobileSidebarDrawerRequestMessage {
    type: typeof MOBILE_SIDEBAR_DRAWER_REQUEST_MESSAGE_TYPE
    /** What the drawer does once it is mounted. */
    action: MobileSidebarDrawerAction
    /** The runtime version of the core stage that asks. */
    runtimeVersion?: string
}

export interface MobileSidebarChunksRequestMessage {
    type: typeof MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE
    requestId: string
    /** The runtime version of the page's sidebar runtime. */
    runtimeVersion?: string
    /** Chunk ids from the drawer manifest, in load order. */
    chunkIds: string[]
}

export interface MobileContentScriptErrorReportMessage {
    type: typeof MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE
    kind: 'error' | 'message'
    message: string
    name?: string
    stack?: string
    context?: string
    errorClass?: 'red' | 'yellow' | 'green'
}

export type MobileHotkeyDiagnosticStage =
    | 'service-initialized'
    | 'service-cleaned-up'
    | 'binding-queued'
    | 'binding-registered'
    | 'shortcut-triggered'
    | 'shortcut-emitted'
    | 'tooltip-initialize-called'
    | 'tooltip-initialized'
    | 'tooltip-cleanup-called'
    | 'tooltip-cleaned-up'
    | 'tooltip-event-received'
    | 'highlight-create-started'
    | 'highlight-create-rejected'
    | 'highlight-selector-created'
    | 'annotation-save-started'
    | 'annotation-save-completed'

export interface MobileHotkeyDiagnosticMessage {
    type: typeof MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE
    stage: MobileHotkeyDiagnosticStage
    runtimeId: string
    bindingId?: string
    traceId?: string
    shortcutId?: string
    shortcutCombo?: string
    details?: Record<string, string | number | boolean | null>
}

export interface MobileNativeFetchRequestMessage {
    type: typeof MOBILE_NATIVE_FETCH_REQUEST_MESSAGE_TYPE
    requestId: string
    url: string
    method: string
    headers: Record<string, string>
    body?: string | null
}

export interface MobileNativeFetchResponseMessage {
    type: typeof MOBILE_NATIVE_FETCH_RESPONSE_MESSAGE_TYPE
    requestId: string
    status?: number
    statusText?: string
    headers?: Record<string, string>
    body?: string | null
    error?: string
}

export interface MobileNativeAssetFetchRequestMessage {
    type: typeof MOBILE_NATIVE_ASSET_FETCH_REQUEST_MESSAGE_TYPE
    requestId: string
    url: string
}

export interface MobileNativeAssetFetchResponseMessage {
    type: typeof MOBILE_NATIVE_ASSET_FETCH_RESPONSE_MESSAGE_TYPE
    requestId: string
    dataUri?: string
    error?: string
}

export type MobileShellColorThemeChangedEvent = MobileRpcEvent & {
    moduleName: typeof MOBILE_SHELL_RPC_MODULE_NAME
    event: typeof MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT
    args: [MobileShellColorThemeChangedPayload]
}

export function createMobileSelectorScrollRequestMessage(
    selectorId: string,
): MobileContentScriptRpcRequestMessage {
    return {
        type: MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
        request: {
            type: 'RPC_REQUEST',
            id: `scroll-to-selector:${selectorId}`,
            moduleName: 'ui',
            methodName: 'anchorAndScrollToSelector',
            args: [
                {
                    contentId: selectorId,
                },
            ],
        },
    }
}

export type MobileWebViewReadySurface = 'dashboard' | 'auth' | 'app'

export interface MobileWebViewReadyMessage {
    type: typeof MOBILE_WEBVIEW_READY_MESSAGE_TYPE
    surface: MobileWebViewReadySurface
}

export type MobileBrowserBridgeMessage =
    | MobileNativeWebSocketRequest
    | MobileNativeWebSocketEvent
    | MobileBrowserNavigationStateMessage
    | MobileBrowserNavigationCommandMessage
    | MobileDashboardBackRequestMessage
    | MobileDashboardBackStateMessage
    | MobileOverlayBackRequestMessage
    | MobileOverlayBackStateMessage
    | MobileBrowserOpenExternalUrlMessage
    | MobileBrowserOpenUrlMessage
    | MobileBrowserActionSidebarVisibilityMessage
    | MobileImageFullscreenRequestMessage
    | MobileVibrationRequestMessage
    | MobileContentScriptRpcRequestMessage
    | MobileContentScriptRpcResponseMessage
    | MobileContentScriptRpcEventMessage
    | MobileContentScriptBridgeReadyMessage
    | MobileContentScriptUiReadyMessage
    | MobileContentScriptBridgeErrorMessage
    | MobileContentScriptErrorReportMessage
    | MobileSidebarDrawerRequestMessage
    | MobileSidebarChunksRequestMessage
    | MobileHotkeyDiagnosticMessage
    | MobileShellColorThemeSyncMessage
    | MobileNativeFetchRequestMessage
    | MobileNativeFetchResponseMessage
    | MobileNativeAssetFetchRequestMessage
    | MobileNativeAssetFetchResponseMessage
    | MobileSaveUrlRequestMessage
    | MobileSaveUrlResultMessage
    | MobileWebViewReadyMessage

function isMobileShellColorThemeChangedPayload(
    value: unknown,
): value is MobileShellColorThemeChangedPayload {
    if (value == null || typeof value !== 'object') {
        return false
    }
    const payload = value as Partial<MobileShellColorThemeChangedPayload>
    const hasValidPreference =
        payload.colorThemePreference == null ||
        payload.colorThemePreference === 'light' ||
        payload.colorThemePreference === 'dark' ||
        payload.colorThemePreference === 'system'

    return (
        (payload.colorTheme === 'light' || payload.colorTheme === 'dark') &&
        hasValidPreference
    )
}

export function isMobileShellColorThemeChangedEvent(
    event: MobileRpcEvent,
): event is MobileShellColorThemeChangedEvent {
    return (
        event.moduleName === MOBILE_SHELL_RPC_MODULE_NAME &&
        event.event === MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT &&
        event.args.length === 1 &&
        isMobileShellColorThemeChangedPayload(event.args[0])
    )
}

export function isMobileShellColorThemeSyncMessage(
    value: unknown,
): value is MobileShellColorThemeSyncMessage {
    const message = value as Partial<MobileShellColorThemeSyncMessage>

    return (
        message != null &&
        typeof message === 'object' &&
        message.type === MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE &&
        (message.colorTheme === 'light' || message.colorTheme === 'dark') &&
        message.colorThemePreference === 'system'
    )
}

export function createMobileShellColorThemeSyncMessage(
    colorTheme: MobileShellColorThemeSyncMessage['colorTheme'],
): MobileShellColorThemeSyncMessage {
    return {
        type: MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE,
        colorTheme,
        colorThemePreference: 'system',
    }
}

export function createMobileShellColorThemeChangedMessage(
    colorTheme: MobileShellColorThemeChangedPayload['colorTheme'],
    colorThemePreference: MobileShellColorThemeChangedPayload['colorThemePreference'] = colorTheme,
): MobileContentScriptRpcEventMessage {
    return {
        type: MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
        event: {
            type: 'RPC_EVENT',
            moduleName: MOBILE_SHELL_RPC_MODULE_NAME,
            event: MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT,
            args: [{ colorTheme, colorThemePreference }],
        },
    }
}

export function createMobileVibrationRequestMessage(
    pattern: MobileVibrationPattern,
): MobileVibrationRequestMessage {
    return {
        type: MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE,
        pattern,
    }
}
