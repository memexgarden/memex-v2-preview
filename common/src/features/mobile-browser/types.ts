import type {
  MobileNativeAssetFetchRequestMessage,
  MobileNativeAssetFetchResponseMessage,
  MobileNativeFetchRequestMessage,
  MobileNativeFetchResponseMessage,
  MobileHotkeyDiagnosticMessage,
  MobileVibrationRequestMessage,
  MobileNativeWebSocketEvent,
  MobileNativeWebSocketRequest,
} from "./services/types";

export const MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE =
  "MEMEX_MOBILE_BROWSER_OPEN_URL";

export interface MobileBrowserOpenUrlMessage {
  type: typeof MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE;
  url: string;
  savedUrl?: string;
  selectorId?: string;
  returnToDashboard?: boolean;
}

export const MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE =
  "MEMEX_MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY";

export const MOBILE_SIDEBAR_DRAWER_ACTIONS = [
  "open",
  "savePage",
  "addTag",
  "askAi",
  "search",
  "showNotes",
  "menu",
] as const;
export type MobileSidebarDrawerAction =
  (typeof MOBILE_SIDEBAR_DRAWER_ACTIONS)[number];

export const MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT =
  "memex-mobile-native-bridge-message";

export interface MobileRpcRequest {
  type: "RPC_REQUEST";
  id: string;
  moduleName: string;
  methodName: string;
  args: unknown[];
}

export interface MobileRpcResponse {
  type: "RPC_RESPONSE";
  id: string;
  result?: unknown;
  error?:
    | string
    | {
        message: string;
        errorCode?: string;
      };
  stream?: boolean;
  done?: boolean;
}

export const MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE =
  "MEMEX_MOBILE_BROWSER_NAVIGATION_STATE";
export const MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE =
  "MEMEX_MOBILE_BROWSER_NAVIGATION_COMMAND";
export const MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_DASHBOARD_BACK_REQUEST";
export const MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE =
  "MEMEX_MOBILE_DASHBOARD_BACK_STATE";
export const MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_OVERLAY_BACK_REQUEST";
export const MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE =
  "MEMEX_MOBILE_OVERLAY_BACK_STATE";
export const MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE =
  "MEMEX_MOBILE_BROWSER_OPEN_EXTERNAL_URL";
export const MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_IMAGE_FULLSCREEN_REQUEST";
export const MOBILE_BROWSER_ACTION_SIDEBAR_WIDTH_PX = 45;
export const MOBILE_BROWSER_HEADER_HEIGHT_PX = 49;
export const MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_CONTENT_SCRIPT_RPC_REQUEST";
export const MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE =
  "MEMEX_MOBILE_CONTENT_SCRIPT_RPC_RESPONSE";
export const MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE =
  "MEMEX_MOBILE_CONTENT_SCRIPT_RPC_EVENT";
export const MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE =
  "MEMEX_MOBILE_CONTENT_SCRIPT_RPC_CANCEL";
export const MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE =
  "MEMEX_MOBILE_CONTENT_SCRIPT_BRIDGE_READY";
export const MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE =
  "MEMEX_MOBILE_CONTENT_SCRIPT_UI_READY";
export const MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE =
  "MEMEX_MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR";
// A non-fatal error the runtime caught, for the app's own error reporting.
// Unlike the bridge error, it says nothing about whether the runtime booted.
export const MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE =
  "MEMEX_MOBILE_CONTENT_SCRIPT_ERROR_REPORT";
// Legacy drawer request. The native shell opens the separate sidebar view
// through MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE.
export const MOBILE_SIDEBAR_DRAWER_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_SIDEBAR_DRAWER_REQUEST";
export function isMobileSidebarDrawerAction(
  value: unknown,
): value is MobileSidebarDrawerAction {
  return (MOBILE_SIDEBAR_DRAWER_ACTIONS as readonly unknown[]).includes(value);
}
// The drawer stage's chunk registry asks the app to inject lazy chunks. The
// app answers by injecting them and calling the registry's `completeRequest`,
// or `failRequest` when it cannot load them.
export const MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_SIDEBAR_CHUNKS_REQUEST";
export const MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE =
  "MEMEX_MOBILE_SHELL_COLOR_THEME_SYNC";
export const MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE =
  "MEMEX_MOBILE_SAVE_URL_REQUEST";
export const MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE =
  "MEMEX_MOBILE_SAVE_URL_RESULT";
export const MOBILE_WEBVIEW_READY_MESSAGE_TYPE = "MEMEX_MOBILE_WEBVIEW_READY";
export const MOBILE_SHELL_RPC_MODULE_NAME = "mobileShell";
export const MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT = "colorThemeChanged";

export interface MobileRpcEvent {
  type: "RPC_EVENT";
  moduleName: string;
  event: string;
  args: unknown[];
}

export interface MobileShellColorThemeChangedPayload {
  colorTheme: "light" | "dark";
  colorThemePreference?: "light" | "dark" | "system";
}

export interface MobileShellColorThemeSyncMessage {
  type: typeof MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE;
  colorTheme: "light" | "dark";
  colorThemePreference: "system";
}

export interface MobileBrowserNavigationStateMessage {
  type: typeof MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE;
  url: string;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface MobileBrowserNavigationCommandMessage {
  type: typeof MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE;
  command: "back" | "forward";
}

export interface MobileDashboardBackRequestMessage {
  type: typeof MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE;
}

export interface MobileDashboardBackStateMessage {
  type: typeof MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE;
  canConsumeBack: boolean;
}

/** Native asks the page to close its topmost overlay, as Escape does. */
export interface MobileOverlayBackRequestMessage {
  type: typeof MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE;
}

/** The page tells native whether it has an overlay that back should close. */
export interface MobileOverlayBackStateMessage {
  type: typeof MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE;
  hasOpenOverlay: boolean;
}

export interface MobileBrowserOpenExternalUrlMessage {
  type: typeof MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE;
  url: string;
}

export interface MobileBrowserActionSidebarVisibilityMessage {
  type: typeof MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE;
  isVisible: boolean;
  reason?: "user-preference";
}

export interface MobileImageFullscreenRequestMessage {
  type: typeof MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE;
  url: string;
  altText?: string;
}

export interface MobileSaveUrlRequestMessage {
  type: typeof MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE;
  requestId: string;
  url: string;
}

export interface MobileSaveUrlResultMessage {
  type: typeof MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE;
  requestId: string;
  url: string;
  ok: boolean;
  error?: string;
}

export interface MobileContentScriptRpcRequestMessage {
  type: typeof MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE;
  request: MobileRpcRequest;
}

export interface MobileContentScriptRpcResponseMessage {
  type: typeof MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE;
  response: MobileRpcResponse;
}

export interface MobileContentScriptRpcEventMessage {
  type: typeof MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE;
  event: MobileRpcEvent;
}

export interface MobileContentScriptRpcCancelMessage {
  type: typeof MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE;
  id: string;
}

export interface MobileContentScriptBridgeReadyMessage {
  type: typeof MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE;
}

export interface MobileContentScriptUiReadyMessage {
  type: typeof MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE;
}

export interface MobileContentScriptBridgeErrorMessage {
  type: typeof MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE;
  error: string;
}

export interface MobileSidebarDrawerRequestMessage {
  type: typeof MOBILE_SIDEBAR_DRAWER_REQUEST_MESSAGE_TYPE;
  /** What the drawer does once it is mounted. */
  action: MobileSidebarDrawerAction;
  /** The runtime version of the core stage that asks. */
  runtimeVersion?: string;
}

export interface MobileSidebarChunksRequestMessage {
  type: typeof MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE;
  requestId: string;
  /** The runtime version of the page's sidebar runtime. */
  runtimeVersion?: string;
  /** Chunk ids from the drawer manifest, in load order. */
  chunkIds: string[];
}

export interface MobileContentScriptErrorReportMessage {
  type: typeof MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE;
  kind: "error" | "message";
  message: string;
  name?: string;
  stack?: string;
  context?: string;
  errorClass?: "red" | "yellow" | "green";
}

export type MobileShellColorThemeChangedEvent = MobileRpcEvent & {
  moduleName: typeof MOBILE_SHELL_RPC_MODULE_NAME;
  event: typeof MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT;
  args: [MobileShellColorThemeChangedPayload];
};

export function createMobileSelectorScrollRequestMessage(
  selectorId: string,
): MobileContentScriptRpcRequestMessage {
  return {
    type: MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    request: {
      type: "RPC_REQUEST",
      id: `scroll-to-selector:${selectorId}`,
      moduleName: "ui",
      methodName: "anchorAndScrollToSelector",
      args: [
        {
          contentId: selectorId,
        },
      ],
    },
  };
}

export type MobileWebViewReadySurface = "dashboard" | "auth" | "app";

export interface MobileWebViewReadyMessage {
  type: typeof MOBILE_WEBVIEW_READY_MESSAGE_TYPE;
  surface: MobileWebViewReadySurface;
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
  | MobileContentScriptRpcCancelMessage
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
  | MobileWebViewReadyMessage;

function isMobileShellColorThemeChangedPayload(
  value: unknown,
): value is MobileShellColorThemeChangedPayload {
  if (value == null || typeof value !== "object") {
    return false;
  }
  const payload = value as Partial<MobileShellColorThemeChangedPayload>;
  const hasValidPreference =
    payload.colorThemePreference == null ||
    payload.colorThemePreference === "light" ||
    payload.colorThemePreference === "dark" ||
    payload.colorThemePreference === "system";

  return (
    (payload.colorTheme === "light" || payload.colorTheme === "dark") &&
    hasValidPreference
  );
}

export function isMobileShellColorThemeChangedEvent(
  event: MobileRpcEvent,
): event is MobileShellColorThemeChangedEvent {
  return (
    event.moduleName === MOBILE_SHELL_RPC_MODULE_NAME &&
    event.event === MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT &&
    event.args.length === 1 &&
    isMobileShellColorThemeChangedPayload(event.args[0])
  );
}

export function createMobileShellColorThemeSyncMessage(
  colorTheme: MobileShellColorThemeSyncMessage["colorTheme"],
): MobileShellColorThemeSyncMessage {
  return {
    type: MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE,
    colorTheme,
    colorThemePreference: "system",
  };
}

export const MOBILE_SIDEBAR_PAGE_PATH = "/mobile-sidebar/";

/**
 * App -> sidebar view. Sent when the sidebar view is ready and on every
 * main-frame navigation of the website view. The values come from native
 * WebView navigation events only, never from messages of the website.
 * `documentKey` changes with every new main-frame document; the sidebar view
 * drops its page scope when it changes.
 */
export const MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE =
  "MEMEX_MOBILE_SIDEBAR_PAGE_CONTEXT";

export interface MobileSidebarPageContext {
  url: string | null;
  title: string | null;
  documentKey: string;
  canGoBack: boolean;
  canGoForward: boolean;
  isLoading: boolean;
  /** The library URL the app saved this page under, when it knows one. */
  savedUrl: string | null;
}

export interface MobileSidebarPageContextMessage {
  type: typeof MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE;
  context: MobileSidebarPageContext;
}

/**
 * Page helper -> app. A tap on the phone chrome, the tooltip or a highlight
 * that needs the full sidebar. The app shows the panel and forwards the
 * action to the sidebar view as `MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE`.
 */
export const MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE =
  "MEMEX_MOBILE_PAGE_HELPER_OPEN_SIDEBAR";

export interface MobilePageHelperOpenSidebarMessage {
  type: typeof MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE;
  action: MobileSidebarDrawerAction;
  /** Activating control's vertical center as a fraction of the visible viewport. */
  triggerViewportY?: number;
  /** A clicked highlight; the sidebar view checks it belongs to the page. */
  selectorId?: string;
}

/** App -> sidebar view: run a sidebar action the person tapped. */
export const MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE =
  "MEMEX_MOBILE_SIDEBAR_COMMAND";

export interface MobileSidebarCommandMessage {
  type: typeof MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE;
  action: MobileSidebarDrawerAction;
  /** Activating control's vertical center as a fraction of the visible viewport. */
  triggerViewportY?: number;
  selectorId?: string;
}

/**
 * Sidebar view -> app: show or hide the panel. `overlay` covers the website
 * view (phone: the sidebar draws its own sheet and backdrop). `side` puts the
 * sidebar view next to the website view, `sideWidthPx` wide, and narrows the
 * website view (tablet and desktop layouts).
 */
export const MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE = "MEMEX_MOBILE_SIDEBAR_PANEL";

export interface MobileSidebarPanelMessage {
  type: typeof MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE;
  request: "open" | "close";
  layout: "overlay" | "side";
  sideWidthPx?: number;
}

/**
 * App -> sidebar view: when the app closes the panel itself (hardware Back
 * without an open sidebar overlay), it sends the sidebar view a
 * `MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE` message with `request: 'close'`, so the
 * sidebar UI closes too.
 */

/**
 * Sidebar view -> app: its bridge is listening. The app then sends the page
 * context and starts relaying page helper messages. The sidebar view sends
 * its panel state immediately for the overlay layout. In the side layout,
 * it waits for the sidebar to report its width.
 */
export const MOBILE_SIDEBAR_READY_MESSAGE_TYPE = "MEMEX_MOBILE_SIDEBAR_READY";

/**
 * App -> sidebar view: the page helper of the current document posted
 * `MOBILE_CONTENT_SCRIPT_BRIDGE_READY`. The sidebar view (re)sends its state
 * push for `documentKey` then; calls into the page helper before this may
 * never be answered. The app sends it only for the current main-frame
 * document, after the matching page context.
 */
export const MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE =
  "MEMEX_MOBILE_SIDEBAR_PAGE_HELPER_READY";

export interface MobileSidebarPageHelperReadyMessage {
  type: typeof MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE;
  documentKey: string;
}

// The app's own document-start script in the website view posts
// `MEMEX_MOBILE_WEBVIEW_DOCUMENT_STARTED`. The app handles it before the
// allowlist below and reads no data from it: it only marks that a document
// started; the URL comes from native state.

/**
 * The only message types the app accepts from the website view. Everything
 * else is dropped, including session sync, auth requests, native fetch,
 * native WebSocket, asset fetch, open URL, open external URL, save URL,
 * upgrade, restore purchase, share, theme, vibration and image fullscreen.
 * Those come from the sidebar view instead.
 */
export const MOBILE_PAGE_HELPER_ALLOWED_MESSAGE_TYPES = [
  MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
  MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
  MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
] as const;

/** Largest relayed message, in UTF-16 code units of the JSON string. */
export const MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH = 8 * 1024 * 1024;

/**
 * Document binding of relayed RPC messages. Each relayed
 * `MOBILE_CONTENT_SCRIPT_RPC_*` message carries this field:
 * - Website view -> sidebar view: the app sets it to the `documentKey` of the
 *   website view's current main-frame document when the message arrives,
 *   overwriting any value the page sent. The sidebar view drops messages
 *   whose key is not its current page context's `documentKey`.
 * - Sidebar view -> website view: the sidebar view sets it to the
 *   `documentKey` the message belongs to. The app drops the message unless
 *   that key is still the website view's current document.
 */
export const MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD = "documentKey";

export interface MobileSidebarReadyMessage {
  type: typeof MOBILE_SIDEBAR_READY_MESSAGE_TYPE;
}

/** The page-bridge messages the app receives from the page helper or the sidebar view. */
export type MobilePageBridgeMessage =
  | MobilePageHelperOpenSidebarMessage
  | MobileSidebarPanelMessage
  | MobileSidebarReadyMessage;

/**
 * A relayed RPC message bound to the website view document it belongs to,
 * under `MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD`.
 */
export type MobileDocumentBoundMessage<T> = T & {
  [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]?: string;
};

/** The document key a relayed message names, or null without one. */
export function getMobilePageBridgeDocumentKey(message: object): string | null {
  const documentKey: unknown = Reflect.get(
    message,
    MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD,
  );
  return typeof documentKey === "string" && documentKey.length > 0
    ? documentKey
    : null;
}
