import { getJwtSubject } from "~/utils/jwt";
import { type MobileUpgradeBridgeResult } from "@app/common/features/entitlements/mobile-upgrade-bridge";
import { type MobileRestorePurchaseBridgeResult } from "@app/common/features/entitlements/mobile-restore-purchase-bridge";
import { type MobileShareBridgeResult } from "@app/common/features/mobile-share/mobile-share-bridge";
import { type MobileSelectInstanceBridgeRequest } from "@app/common/features/self-hosting/mobile-instance-bridge";
import { normalizeMemexInstanceOriginInput } from "@app/common/features/self-hosting/endpoints";
import {
  buildMobileRestorePurchaseResultDispatchScript,
  buildMobileShareResultDispatchScript,
  buildMobileSelectInstanceResultDispatchScript,
  buildMobileUpgradeResultDispatchScript,
  isSameOriginAsDashboard,
  MobileBrowserWebViewSurface,
} from "../utils/screen-helpers";
import type { WelcomeScreenOperationBase } from "./welcome-screen-state";
import {
  getEffectiveNativeAuthSession,
  getMobileDashboardUrl,
  isIosPlatform,
} from "./native-session-values";
import { injectJavaScriptIntoWebViewSurface } from "./web-view-surface-scripts";
export interface NativeBridgeRequestSession {
  isInstanceSelectionInFlight: boolean;
}

/** Purchases, sharing and server switches that Memex pages ask the app for. */
export interface NativeBridgeRequestDeps {
  base: WelcomeScreenOperationBase;
  session: NativeBridgeRequestSession;
}

export const createNativeBridgeRequestSession =
  (): NativeBridgeRequestSession => ({ isInstanceSelectionInFlight: false });

/** The purchase account is the native session's user, never one a page names. */
export const runNativeUpgrade = async (
  deps: NativeBridgeRequestDeps,
  params: {
    requestId: string;
    source: string;
  },
  target: MobileBrowserWebViewSurface = "main",
) => {
  const signal = deps.base.getSignal();
  let result: MobileUpgradeBridgeResult;
  try {
    const authSession = getEffectiveNativeAuthSession(deps.base);
    const userId = authSession ? getJwtSubject(authSession.accessToken) : null;
    if (!userId) {
      throw new Error("Cannot open upgrade flow without an authenticated user");
    }
    await deps.base.services.revenuecat.syncUser(userId);
    if (signal.aborted) return;
    result = await deps.base.services.revenuecat.presentUpgradeOffer(params);
  } catch (error) {
    result = {
      requestId: params.requestId,
      source: params.source,
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if (signal.aborted) return;
  injectJavaScriptIntoWebViewSurface(
    deps.base,
    target,
    buildMobileUpgradeResultDispatchScript(result),
  );
};
export const runNativeRestorePurchase = async (
  deps: NativeBridgeRequestDeps,
  params: {
    requestId: string;
    source: string;
  },
  target: MobileBrowserWebViewSurface = "main",
) => {
  const signal = deps.base.getSignal();
  let result: MobileRestorePurchaseBridgeResult;
  try {
    if (!isIosPlatform(deps.base)) {
      throw new Error("Restore purchase is only available on iOS");
    }
    result = await deps.base.services.revenuecat.restorePurchases(params);
  } catch (error) {
    result = {
      requestId: params.requestId,
      source: params.source,
      outcome: "error",
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if (signal.aborted) return;
  injectJavaScriptIntoWebViewSurface(
    deps.base,
    target,
    buildMobileRestorePurchaseResultDispatchScript(result),
  );
};
export const runNativeShare = async (
  deps: NativeBridgeRequestDeps,
  params: {
    requestId: string;
    source: string;
    title?: string;
    text?: string;
    url?: string;
  },
  target: MobileBrowserWebViewSurface = "main",
) => {
  const signal = deps.base.getSignal();
  let result: MobileShareBridgeResult;
  try {
    const shareResult = await deps.base.services.nativeShare.share(params);
    result = {
      requestId: params.requestId,
      source: params.source,
      status: shareResult.status,
      activityType: shareResult.activityType,
    };
  } catch (error) {
    result = {
      requestId: params.requestId,
      source: params.source,
      status: "error",
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if (signal.aborted) return;
  injectJavaScriptIntoWebViewSurface(
    deps.base,
    target,
    buildMobileShareResultDispatchScript(result),
  );
};
/**
 * The sending frame must be on the instance's origin, and the surface's
 * top-level page on its /auth route. The frame URL alone cannot show the
 * route: Android reports only the sender's origin.
 */
export function isInstanceSelectionRequestAllowed(
  deps: NativeBridgeRequestDeps,
  frameUrl: string,
  topLevelUrl: string | null | undefined,
): boolean {
  if (
    !topLevelUrl ||
    !isSameOriginAsDashboard(frameUrl, getMobileDashboardUrl(deps.base)) ||
    !isSameOriginAsDashboard(topLevelUrl, getMobileDashboardUrl(deps.base))
  ) {
    return false;
  }
  try {
    return ["/auth", "/auth/"].includes(new URL(topLevelUrl).pathname);
  } catch {
    return false;
  }
}
export const dispatchInstanceSelectionFailure = (
  deps: NativeBridgeRequestDeps,
  requestId: string,
  error: string,
  target: Extract<MobileBrowserWebViewSurface, "main" | "auth">,
) => {
  injectJavaScriptIntoWebViewSurface(
    deps.base,
    target,
    buildMobileSelectInstanceResultDispatchScript(
      { requestId, error },
      new URL(getMobileDashboardUrl(deps.base)).origin,
    ),
  );
};
/** A successful switch reloads the app, so only a failure is reported back to the page. */
export const runInstanceSelection = async (
  deps: NativeBridgeRequestDeps,
  request: MobileSelectInstanceBridgeRequest,
  target: Extract<MobileBrowserWebViewSurface, "main" | "auth">,
) => {
  if (deps.session.isInstanceSelectionInFlight) {
    dispatchInstanceSelectionFailure(
      deps,
      request.requestId,
      "Another server switch is already in progress",
      target,
    );
    return;
  }
  const signal = deps.base.getSignal();
  deps.session.isInstanceSelectionInFlight = true;
  try {
    const mobileInstance = deps.base.getInputs().background.mobileInstance;
    if (!mobileInstance) {
      throw new Error("This app cannot switch Memex servers");
    }
    await mobileInstance.selectInstance(
      request.origin === null
        ? null
        : normalizeMemexInstanceOriginInput(request.origin),
    );
  } catch (error) {
    deps.base.services.errorHandling.captureError(error, {
      context: "Switch the mobile app to another Memex instance",
      errorClass: "red",
    });
    if (signal.aborted) return;
    dispatchInstanceSelectionFailure(
      deps,
      request.requestId,
      error instanceof Error
        ? error.message
        : "Could not switch the Memex server",
      target,
    );
  } finally {
    deps.session.isInstanceSelectionInFlight = false;
  }
};
/** Return to the default deployment from the main web view failure screen. */
export const switchToDefaultInstance = async (
  deps: NativeBridgeRequestDeps,
) => {
  try {
    const mobileInstance = deps.base.getInputs().background.mobileInstance;
    if (!mobileInstance) {
      throw new Error("This app cannot switch Memex servers");
    }
    await mobileInstance.selectInstance(null);
  } catch (error) {
    deps.base.services.errorHandling.captureError(error, {
      context:
        "Return the mobile app to the default deployment after a load failure",
      errorClass: "red",
    });
    throw error;
  }
};
