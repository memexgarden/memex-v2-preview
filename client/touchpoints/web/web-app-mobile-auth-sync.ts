import { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE } from "@/features/auth/ui/mobile-auth-state-bridge";
import { MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE } from "@/features/auth/ui/mobile-auth-session-bridge";
import { isNativeHostCapabilityAvailable } from "@/features/core/utils/host-environment";
import { getDashboardAuthSyncConfig } from "./app/auth-sync-config";
import { websiteSessionBackground } from "./website-session";
import type {
  WebAppInnerLogicInputs,
  WebAppInnerLogicState,
} from "./web-app-inner-logic";

/** The auth relay fields of the dashboard auth sync config, as one comparable key. */
export function getAuthRelayKey(inputs: WebAppInnerLogicInputs): string {
  const config = getDashboardAuthSyncConfig({
    search: inputs.search,
    pathname: inputs.pathname,
    hasUser: inputs.hasAuthSession === true,
  });
  return JSON.stringify([config.shouldHandleAuthRelay, config.requestId]);
}

export function readPendingDashboardAuthRedirect(): WebAppInnerLogicState {
  return {
    pendingDashboardAuthRedirectAt:
      websiteSessionBackground.getDashboardAuthRedirectPendingAt(),
    pendingDashboardAuthRedirectCheckedAt: Date.now(),
  };
}

interface ReactNativeWebViewBridge {
  postMessage(message: string): void;
}

type WindowWithMobileBridge = Window & {
  ReactNativeWebView?: ReactNativeWebViewBridge;
};

export function postMobileAuthStateSync(params: {
  windowObject: Window;
  hasAuthSession: boolean;
  userId?: string | null;
  remainingUsageBalanceMicros?: number;
}) {
  if (!isNativeHostCapabilityAvailable(params.windowObject, "nativeShell")) {
    return;
  }
  const bridge = (params.windowObject as WindowWithMobileBridge)
    .ReactNativeWebView;
  if (typeof bridge?.postMessage !== "function") {
    return;
  }
  const payload = JSON.stringify({
    type: MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE,
    hasAuthSession: params.hasAuthSession,
    userId: params.userId ?? undefined,
    remainingUsageBalanceMicros: params.remainingUsageBalanceMicros,
  });
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage is the React Native WebView bridge and takes a single string argument with no targetOrigin.
  bridge.postMessage(payload);
}

function postMobileAuthSessionSync(params: {
  windowObject: Window;
  session: AuthSessionPayload;
}) {
  if (!isNativeHostCapabilityAvailable(params.windowObject, "nativeShell")) {
    return;
  }
  const bridge = (params.windowObject as WindowWithMobileBridge)
    .ReactNativeWebView;
  if (typeof bridge?.postMessage !== "function") {
    return;
  }
  const payload = JSON.stringify({
    type: MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE,
    session: params.session,
  });
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage is the React Native WebView bridge and takes a single string argument with no targetOrigin.
  bridge.postMessage(payload);
}

/** Gives the session of the signed-in user to the native app. */
export function syncMobileAuthSessionEffect({
  auth,
  windowObject,
}: {
  auth: { refreshIdToken(): Promise<AuthSessionPayload> };
  windowObject: Window;
}): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: () => auth.refreshIdToken(),
    catch: (error) => error,
  }).pipe(
    Effect.flatMap((session) =>
      Effect.try({
        try: () => postMobileAuthSessionSync({ windowObject, session }),
        catch: (error) => error,
      }),
    ),
  );
}
