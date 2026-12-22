import type { MobileBrowserOpenUrlMessage } from "@app/common/features/mobile-browser/types";
export * from "@app/common/features/mobile-browser/types";

export interface MobileAssetProxy {
  fetchMobileProxiedAssetDataUri(url: string): Promise<string | null>;
  getMobileProxiedAssetDataUri(url: string): string | null;
  getMobileProxiedAssetsVersion(): number;
  shouldProxyMobileAssetUrl(url: string): boolean;
  subscribeToMobileProxiedAssets(listener: () => void): () => void;
}

// The page bridge contract that the mobile sidebar page uses.
export {
  MOBILE_PAGE_CONTENT_MAX_LENGTH,
  MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE,
  MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE,
  MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE,
  MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
  MOBILE_SIDEBAR_READY_MESSAGE_TYPE,
  PAGE_HELPER_ALLOWED_CALLS,
  PAGE_HELPER_CONTENT_SCRIPT_MODULE,
  type MobileSidebarPageContext,
  type MobileSidebarPanelMessage,
  type PageHelperAllowedModule,
} from "@app/common/features/mobile-browser/page-bridge-protocol";
export {
  MOBILE_BROWSER_ACTION_SIDEBAR_WIDTH_PX,
  MOBILE_BROWSER_HEADER_HEIGHT_PX,
  MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
  MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
  MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
  createMobileShellColorThemeChangedMessage,
  isMobileShellColorThemeSyncMessage,
  isMobileSidebarDrawerAction,
  type MobileBrowserActionSidebarVisibilityMessage,
  type MobileDashboardBackRequestMessage,
  type MobileDashboardBackStateMessage,
  type MobileOverlayBackRequestMessage,
  type MobileOverlayBackStateMessage,
} from "@app/common/features/mobile-browser/mobile-browser-messages";
import type { MobileBrowserActionSidebarVisibilityMessage } from "@app/common/features/mobile-browser/mobile-browser-messages";

export interface MobileActionSidebarBridgeServiceInterface {
  postVisibility(
    isVisible: boolean,
    reason?: MobileBrowserActionSidebarVisibilityMessage["reason"],
  ): void;
}

export interface MobileBrowserServiceInterface {
  openUrl(params: Omit<MobileBrowserOpenUrlMessage, "type">): void;
}
