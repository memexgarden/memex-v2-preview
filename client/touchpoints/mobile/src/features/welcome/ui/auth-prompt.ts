import type { WebViewMessageEvent } from "react-native-webview/lib/WebViewTypes";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { isSameOriginAsDashboard } from "../utils/web-view-urls";
import { MobileBrowserWebViewSurface } from "../utils/web-view-state-types";
import type { StateUpdate, WelcomeScreenState } from "./welcome-screen-state";
import { resolveStateUpdate } from "./welcome-screen-state-updates";
import {
  INVALID_NATIVE_AUTH_SESSION_REASONS,
  POST_AUTH_SESSION_SETTLE_MS,
} from "./welcome-screen-helpers";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import {
  doesNativeAuthSessionMatchApiUrl,
  getEffectiveNativeAuthSession,
  getMobileAuthUrl,
  getNativeAuthSession,
  getRawOAuthCallbackUrl,
} from "./native-session-values";
import { openDashboardInMainWebView } from "./main-web-view-navigation";
import {
  initialSharedUrl,
  shouldWaitForInitialShareIntent,
} from "./share-launch-values";

/** The sign-in view and the rules that decide when the auth prompt opens. */
export type AuthPromptDeps = WelcomeScreenDeps<
  "getInputs" | "getState" | "globalLogic" | "services" | "setState",
  "auth" | "child" | "main" | "share"
>;

export const setAuthWebViewState = (
  deps: AuthPromptDeps,
  value: StateUpdate<WelcomeScreenState["authWebViewState"]>,
) => {
  const authWebViewState = resolveStateUpdate(
    deps.base.getState().authWebViewState,
    value,
  );
  // A new auth web view starts on its own page.
  if (authWebViewState !== deps.base.getState().authWebViewState) {
    deps.auth.authWebViewNavigationUrl = null;
  }
  deps.base.setState({ authWebViewState });
};
export const handlePendingAuthRequired = (deps: AuthPromptDeps) => {
  if (deps.base.globalLogic.plugins.auth.state.hasAuthSession == null) {
    return;
  }
  const pendingAuthRequired = deps.auth.pendingAuthRequired;
  deps.auth.pendingAuthRequired = null;
  if (
    !pendingAuthRequired ||
    deps.base.globalLogic.plugins.auth.state.currentAuthSession ||
    deps.base.globalLogic.plugins.auth.state.hasAuthSession
  ) {
    return;
  }
  openAuthWebView(
    deps,
    pendingAuthRequired.reason,
    pendingAuthRequired.openerSurface,
  );
};
export const handleNativeAuthSessionBackendMismatch = (
  deps: AuthPromptDeps,
) => {
  if (
    !getNativeAuthSession(deps.base) ||
    doesNativeAuthSessionMatchApiUrl(deps.base)
  ) {
    return;
  }
  openAuthWebView(deps, "native-auth-session-backend-mismatch", "child");
};
export const handleMissingChildAuthSession = (deps: AuthPromptDeps) => {
  const childWebViewState = deps.base.getState().childWebViewState;
  if (
    !childWebViewState ||
    childWebViewState.error ||
    deps.base.globalLogic.plugins.auth.state.hasAuthSession == null ||
    getEffectiveNativeAuthSession(deps.base)
  ) {
    return;
  }
  openAuthWebView(deps, "child-webview-missing-shell-session", "child");
};
export const handleInitialNativeAuthRouting = (deps: AuthPromptDeps) => {
  if (
    shouldWaitForInitialShareIntent(deps) ||
    deps.base.getState().childWebViewState ||
    deps.base.getState().pendingSharedSaveUrl ||
    deps.base.getState().nativeShareSavePageLoadingState ||
    deps.base.getState().saveUrlRequestFailureState
  ) {
    return;
  }
  if (initialSharedUrl(deps) || getRawOAuthCallbackUrl(deps.base)) {
    return;
  }
  if (deps.base.globalLogic.plugins.auth.state.hasAuthSession == null) {
    return;
  }
  if (!deps.base.getState().currentWebViewUrl) {
    openDashboardInMainWebView(deps);
  }
};
export const getAuthSessionCompletionKey = (
  deps: AuthPromptDeps,
  session: AuthSessionPayload,
): string =>
  `${session.accessToken}:${session.refreshToken}:${session.expiresAt ?? ""}`;
export const completeAuthWebViewSignIn = (
  deps: AuthPromptDeps,
  session: AuthSessionPayload,
) => {
  const sessionKey = getAuthSessionCompletionKey(deps, session);
  deps.auth.lastAuthSessionAcceptedAt = Date.now();
  setAuthWebViewState(deps, null);
  if (deps.auth.lastCompletedAuthWebViewSessionKey !== sessionKey) {
    deps.auth.lastCompletedAuthWebViewSessionKey = sessionKey;
  }
};
export const hasRecentlyAcceptedAuthSession = (deps: AuthPromptDeps) => {
  return (
    deps.auth.lastAuthSessionAcceptedAt > 0 &&
    Date.now() - deps.auth.lastAuthSessionAcceptedAt <
      POST_AUTH_SESSION_SETTLE_MS
  );
};
export const shouldKeepNativeSessionDuringAuthSettle = (
  deps: AuthPromptDeps,
) => {
  return (
    getNativeAuthSession(deps.base) != null &&
    (hasRecentlyAcceptedAuthSession(deps) ||
      deps.base.globalLogic.plugins.auth.state.currentUserId != null)
  );
};
export const shouldSuppressAuthPromptForNativeSession = (
  deps: AuthPromptDeps,
  reason?: string,
) => {
  return (
    (reason == null || INVALID_NATIVE_AUTH_SESSION_REASONS.has(reason)) &&
    shouldKeepNativeSessionDuringAuthSettle(deps)
  );
};
export const shouldIgnoreStaleEmptyAuthSessionSync = (
  deps: AuthPromptDeps,
  reason?: string,
) => {
  return shouldSuppressAuthPromptForNativeSession(deps, reason);
};
export const openAuthWebView = (
  deps: AuthPromptDeps,
  reason?: string,
  openerSurface: MobileBrowserWebViewSurface = "main",
) => {
  if (deps.base.getState().authWebViewState) {
    return;
  }
  if (shouldSuppressAuthPromptForNativeSession(deps, reason)) {
    return;
  }
  const msSinceAcceptedSession =
    Date.now() - deps.auth.lastAuthSessionAcceptedAt;
  const shouldBypassStaleAuthRequiredGuard =
    reason != null && INVALID_NATIVE_AUTH_SESSION_REASONS.has(reason);
  if (msSinceAcceptedSession < 4000 && !shouldBypassStaleAuthRequiredGuard) {
    return;
  }
  if (
    deps.base.globalLogic.plugins.auth.state.currentAuthSession &&
    !shouldBypassStaleAuthRequiredGuard
  ) {
    return;
  }
  if (shouldBypassStaleAuthRequiredGuard) {
    deps.auth.lastAuthSessionAcceptedAt = 0;
    deps.auth.lastCompletedAuthWebViewSessionKey = null;
    deps.base.globalLogic.plugins.auth.setNativeAuthSession(null);
  }
  if (deps.base.globalLogic.plugins.auth.state.hasAuthSession == null) {
    deps.auth.pendingAuthRequired = {
      reason,
      openerSurface,
    };
    return;
  }
  deps.auth.lastCompletedAuthWebViewSessionKey = null;
  setAuthWebViewState(deps, {
    url: getMobileAuthUrl(deps.base),
    openerSurface,
    reason,
  });
};
export const requestAuthFromWebViewSurface = (
  deps: AuthPromptDeps,
  reason: string | undefined,
  openerSurface: MobileBrowserWebViewSurface,
) => {
  // No web view gets the native session: a Memex page signs in with
  // its own origin's session, so a known session only closes the prompt.
  if (shouldSuppressAuthPromptForNativeSession(deps, reason)) {
    if (getNativeAuthSession(deps.base)) {
      deps.auth.lastAuthSessionAcceptedAt = Date.now();
      setAuthWebViewState(deps, null);
    }
    return;
  }
  const isInvalidRuntimeAuthSession =
    reason != null && INVALID_NATIVE_AUTH_SESSION_REASONS.has(reason);
  if (
    !isInvalidRuntimeAuthSession &&
    getEffectiveNativeAuthSession(deps.base)
  ) {
    deps.auth.lastAuthSessionAcceptedAt = Date.now();
    setAuthWebViewState(deps, null);
    return;
  }
  openAuthWebView(deps, reason, openerSurface);
};
/** Like the main view: the auth modal's frame and top-level page on the instance origin. */
export function isTrustedAuthWebViewMessage(
  deps: AuthPromptDeps,
  event: WebViewMessageEvent,
): boolean {
  const topLevelUrl =
    deps.auth.authWebViewNavigationUrl ??
    deps.base.getState().authWebViewState?.url;
  return (
    topLevelUrl != null &&
    isSameOriginAsDashboard(
      event.nativeEvent.url,
      getMobileAuthUrl(deps.base),
    ) &&
    isSameOriginAsDashboard(topLevelUrl, getMobileAuthUrl(deps.base))
  );
}
export const closeAuthWebView = (deps: AuthPromptDeps) => {
  deps.child.pendingChildWebViewOpen = null;
  setAuthWebViewState(deps, null);
};
