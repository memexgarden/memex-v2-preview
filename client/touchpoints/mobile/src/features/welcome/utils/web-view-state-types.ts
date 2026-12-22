import type {
  MobileContentScriptRpcEventMessage,
  MobileContentScriptRpcRequestMessage,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import type { SupportedMobileOAuthProvider } from "../ui/mobile-webview-bridge";
import type { MobileSaveUrlChildWebViewState } from "../ui/mobile-save-url-state";

export type MobileOAuthOverlayState = {
  mode: "bridge" | "fallback";
  authorizeUrl: string;
  callbackUrl: string;
  provider: SupportedMobileOAuthProvider;
  targetSurface: MobileBrowserWebViewSurface;
  requestId?: string;
  error?: string | null;
};

export type PendingExternalOAuthState = {
  mode: "bridge" | "fallback";
  provider: SupportedMobileOAuthProvider;
  callbackUrl: string;
  requestId?: string;
};

export type MainWebViewErrorState = {
  url: string;
  description: string;
};

export type ChildWebViewState = MobileSaveUrlChildWebViewState;

export type MobileBrowserWebViewSurface =
  "main" | "child" | "auth" | "bridge" | "sidebar";

export type AuthWebViewState = {
  url: string;
  openerSurface: MobileBrowserWebViewSurface;
  reason?: string;
};

export type ChildContentScriptInjectionAttempt = {
  key: string;
  count: number;
  firstAttemptAt: number;
  lastAttemptAt: number;
  reportedStalled: boolean;
};

export type PendingBridgeMessage = {
  target: MobileBrowserWebViewSurface;
  message:
    MobileContentScriptRpcRequestMessage | MobileContentScriptRpcEventMessage;
};

export type FailedPageOpenTarget = {
  label: string;
};
