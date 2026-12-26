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
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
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

const setAuthWebViewState = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState" | "auth">,
  value: StateUpdate<WelcomeScreenState["authWebViewState"]>,
) => {
  const authWebViewState = resolveStateUpdate(
    deps.getState().authWebViewState,
    value,
  );
  // A new auth web view starts on its own page.
  if (authWebViewState !== deps.getState().authWebViewState) {
    deps.auth.authWebViewNavigationUrl = null;
  }
  deps.setState({ authWebViewState });
};
export const handlePendingAuthRequired = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "auth"
  >,
) => {
  if (deps.globalLogic.plugins.auth.state.hasAuthSession == null) {
    return;
  }
  const pendingAuthRequired = deps.auth.pendingAuthRequired;
  deps.auth.pendingAuthRequired = null;
  if (
    !pendingAuthRequired ||
    deps.globalLogic.plugins.auth.state.currentAuthSession ||
    deps.globalLogic.plugins.auth.state.hasAuthSession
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
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "auth"
  >,
) => {
  if (!getNativeAuthSession(deps) || doesNativeAuthSessionMatchApiUrl(deps)) {
    return;
  }
  openAuthWebView(deps, "native-auth-session-backend-mismatch", "child");
};
export const handleMissingChildAuthSession = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "auth"
  >,
) => {
  const childWebViewState = deps.getState().childWebViewState;
  if (
    !childWebViewState ||
    childWebViewState.error ||
    deps.globalLogic.plugins.auth.state.hasAuthSession == null ||
    getEffectiveNativeAuthSession(deps)
  ) {
    return;
  }
  openAuthWebView(deps, "child-webview-missing-shell-session", "child");
};
export const handleInitialNativeAuthRouting = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "main"
    | "share"
  >,
) => {
  if (
    shouldWaitForInitialShareIntent(deps) ||
    deps.getState().childWebViewState ||
    deps.getState().pendingSharedSaveUrl ||
    deps.getState().nativeShareSavePageLoadingState ||
    deps.getState().saveUrlRequestFailureState
  ) {
    return;
  }
  if (initialSharedUrl(deps) || getRawOAuthCallbackUrl(deps)) {
    return;
  }
  if (deps.globalLogic.plugins.auth.state.hasAuthSession == null) {
    return;
  }
  if (!deps.getState().currentWebViewUrl) {
    openDashboardInMainWebView(deps);
  }
};
const getAuthSessionCompletionKey = (session: AuthSessionPayload): string =>
  `${session.accessToken}:${session.refreshToken}:${session.expiresAt ?? ""}`;
export const completeAuthWebViewSignIn = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState" | "auth">,
  session: AuthSessionPayload,
) => {
  const sessionKey = getAuthSessionCompletionKey(session);
  deps.auth.lastAuthSessionAcceptedAt = Date.now();
  setAuthWebViewState(deps, null);
  if (deps.auth.lastCompletedAuthWebViewSessionKey !== sessionKey) {
    deps.auth.lastCompletedAuthWebViewSessionKey = sessionKey;
  }
};
const hasRecentlyAcceptedAuthSession = (
  deps: Pick<WelcomeScreenContext, "auth">,
) => {
  return (
    deps.auth.lastAuthSessionAcceptedAt > 0 &&
    Date.now() - deps.auth.lastAuthSessionAcceptedAt <
      POST_AUTH_SESSION_SETTLE_MS
  );
};
const shouldKeepNativeSessionDuringAuthSettle = (
  deps: Pick<WelcomeScreenContext, "globalLogic" | "auth">,
) => {
  return (
    getNativeAuthSession(deps) != null &&
    (hasRecentlyAcceptedAuthSession(deps) ||
      deps.globalLogic.plugins.auth.state.currentUserId != null)
  );
};
const shouldSuppressAuthPromptForNativeSession = (
  deps: Pick<WelcomeScreenContext, "globalLogic" | "auth">,
  reason?: string,
) => {
  return (
    (reason == null || INVALID_NATIVE_AUTH_SESSION_REASONS.has(reason)) &&
    shouldKeepNativeSessionDuringAuthSettle(deps)
  );
};
export const shouldIgnoreStaleEmptyAuthSessionSync = (
  deps: Pick<WelcomeScreenContext, "globalLogic" | "auth">,
  reason?: string,
) => {
  return shouldSuppressAuthPromptForNativeSession(deps, reason);
};
export const openAuthWebView = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "auth"
  >,
  reason?: string,
  openerSurface: MobileBrowserWebViewSurface = "main",
) => {
  if (deps.getState().authWebViewState) {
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
    deps.globalLogic.plugins.auth.state.currentAuthSession &&
    !shouldBypassStaleAuthRequiredGuard
  ) {
    return;
  }
  if (shouldBypassStaleAuthRequiredGuard) {
    deps.auth.lastAuthSessionAcceptedAt = 0;
    deps.auth.lastCompletedAuthWebViewSessionKey = null;
    deps.globalLogic.plugins.auth.setNativeAuthSession(null);
  }
  if (deps.globalLogic.plugins.auth.state.hasAuthSession == null) {
    deps.auth.pendingAuthRequired = {
      reason,
      openerSurface,
    };
    return;
  }
  deps.auth.lastCompletedAuthWebViewSessionKey = null;
  setAuthWebViewState(deps, {
    url: getMobileAuthUrl(deps),
    openerSurface,
    reason,
  });
};
/** Signs out a session that the server refused, then shows the sign-in page. */
export const rejectNativeAuthSession = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "auth"
  >,
  session: AuthSessionPayload,
) => {
  // A session that replaced the refused one stays.
  if (getNativeAuthSession(deps) !== session) return;
  deps.globalLogic.plugins.auth.setNativeAuthSession(null);
  promptSaveSignIn(deps);
};
/** Shows the sign-in page for a shared link that waits for a session. */
export const promptSaveSignIn = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "auth"
  >,
) => {
  // The guard for prompts right after a sign-in does not apply: there is no session.
  deps.auth.lastAuthSessionAcceptedAt = 0;
  openAuthWebView(deps, "native-share-save-missing-shell-session", "child");
};
export const requestAuthFromWebViewSurface = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "auth"
  >,
  reason: string | undefined,
  openerSurface: MobileBrowserWebViewSurface,
) => {
  // No web view gets the native session: a Memex page signs in with
  // its own origin's session, so a known session only closes the prompt.
  if (shouldSuppressAuthPromptForNativeSession(deps, reason)) {
    if (getNativeAuthSession(deps)) {
      deps.auth.lastAuthSessionAcceptedAt = Date.now();
      setAuthWebViewState(deps, null);
    }
    return;
  }
  const isInvalidRuntimeAuthSession =
    reason != null && INVALID_NATIVE_AUTH_SESSION_REASONS.has(reason);
  if (!isInvalidRuntimeAuthSession && getEffectiveNativeAuthSession(deps)) {
    deps.auth.lastAuthSessionAcceptedAt = Date.now();
    setAuthWebViewState(deps, null);
    return;
  }
  openAuthWebView(deps, reason, openerSurface);
};
/** Like the main view: the auth modal's frame and top-level page on the instance origin. */
export function isTrustedAuthWebViewMessage(
  deps: Pick<WelcomeScreenContext, "services" | "getState" | "auth">,
  event: WebViewMessageEvent,
): boolean {
  const topLevelUrl =
    deps.auth.authWebViewNavigationUrl ?? deps.getState().authWebViewState?.url;
  return (
    topLevelUrl != null &&
    isSameOriginAsDashboard(event.nativeEvent.url, getMobileAuthUrl(deps)) &&
    isSameOriginAsDashboard(topLevelUrl, getMobileAuthUrl(deps))
  );
}
export const closeAuthWebView = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState" | "child" | "auth">,
) => {
  deps.child.pendingChildWebViewOpen = null;
  setAuthWebViewState(deps, null);
};
