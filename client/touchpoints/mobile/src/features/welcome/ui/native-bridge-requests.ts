import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { getJwtSubject } from "~/features/core/utils/jwt";
import type {
  MobileUpgradeBridgeResult,
  MobileRestorePurchaseBridgeResult,
} from "@app/common/features/entitlements/types";
import type { MobileShareBridgeResult } from "@app/common/features/mobile-share/types";
import type { MobileSelectInstanceBridgeRequest } from "@app/common/features/self-hosting/types";
import { normalizeMemexInstanceOriginInput } from "@app/common/features/core/utils/public-endpoints";
import {
  buildMobileRestorePurchaseResultDispatchScript,
  buildMobileShareResultDispatchScript,
  buildMobileSelectInstanceResultDispatchScript,
  buildMobileUpgradeResultDispatchScript,
} from "../utils/native-dispatch-scripts";
import { isSameOriginAsDashboard } from "../utils/web-view-urls";
import { MobileBrowserWebViewSurface } from "../utils/web-view-state-types";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getMobileDashboardUrl,
  isIosPlatform,
} from "./native-session-values";
import { injectJavaScriptIntoWebViewSurface } from "./web-view-surface-scripts";

/** The purchase account is the native session's user, never one a page names. */
export const runNativeUpgrade = async (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getInputs" | "getSignal"
  >,
  params: {
    requestId: string;
    source: string;
  },
  target: MobileBrowserWebViewSurface = "main",
) => {
  const signal = deps.getSignal();
  let result: MobileUpgradeBridgeResult;
  try {
    const authSession = getEffectiveNativeAuthSession(deps);
    const userId = authSession ? getJwtSubject(authSession.accessToken) : null;
    if (!userId) {
      throw new Error("Cannot open upgrade flow without an authenticated user");
    }
    await deps.services.revenuecat.syncUser(userId);
    if (signal.aborted) return;
    result = await deps.services.revenuecat.presentUpgradeOffer(params);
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
    deps,
    target,
    buildMobileUpgradeResultDispatchScript(result),
  );
};
export const runNativeRestorePurchase = async (
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "getSignal">,
  params: {
    requestId: string;
    source: string;
  },
  target: MobileBrowserWebViewSurface = "main",
) => {
  const signal = deps.getSignal();
  let result: MobileRestorePurchaseBridgeResult;
  try {
    if (!isIosPlatform(deps)) {
      throw new Error("Restore purchase is only available on iOS");
    }
    result = await deps.services.revenuecat.restorePurchases(params);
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
    deps,
    target,
    buildMobileRestorePurchaseResultDispatchScript(result),
  );
};
export const runNativeShare = async (
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "getSignal">,
  params: {
    requestId: string;
    source: string;
    title?: string;
    text?: string;
    url?: string;
  },
  target: MobileBrowserWebViewSurface = "main",
) => {
  const signal = deps.getSignal();
  let result: MobileShareBridgeResult;
  try {
    const shareResult = await deps.services.nativeShare.share(params);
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
    deps,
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
  deps: Pick<WelcomeScreenContext, "services">,
  frameUrl: string,
  topLevelUrl: string | null | undefined,
): boolean {
  if (
    !topLevelUrl ||
    !isSameOriginAsDashboard(frameUrl, getMobileDashboardUrl(deps)) ||
    !isSameOriginAsDashboard(topLevelUrl, getMobileDashboardUrl(deps))
  ) {
    return false;
  }
  try {
    return ["/auth", "/auth/"].includes(new URL(topLevelUrl).pathname);
  } catch {
    return false;
  }
}
const dispatchInstanceSelectionFailure = (
  deps: Pick<WelcomeScreenContext, "services" | "getInputs">,
  requestId: string,
  error: string,
  target: Extract<MobileBrowserWebViewSurface, "main" | "auth">,
) => {
  injectJavaScriptIntoWebViewSurface(
    deps,
    target,
    buildMobileSelectInstanceResultDispatchScript(
      { requestId, error },
      new URL(getMobileDashboardUrl(deps)).origin,
    ),
  );
};

// The switch can fail after its screen closes.
function reportSwitchFailure(
  errorHandling: WelcomeScreenContext["services"]["errorHandling"],
  error: unknown,
  context: string,
) {
  errorHandling.captureError(error, { context, errorClass: "red" });
}

function selectInstance({
  deps,
  origin,
  context,
}: {
  deps: Pick<WelcomeScreenContext, "services" | "getInputs">;
  origin: string | null;
  context: string;
}) {
  return Effect.tryPromise({
    try: () => {
      const mobileInstance = deps.getInputs().background.mobileInstance;
      if (!mobileInstance) {
        throw new Error("This app cannot switch Memex servers");
      }
      return mobileInstance.selectInstance(
        origin === null ? null : normalizeMemexInstanceOriginInput(origin),
      );
    },
    catch: (error) => error,
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        reportSwitchFailure(deps.services.errorHandling, error, context),
      ),
    ),
    Effect.uninterruptible,
  );
}

/** A successful switch reloads the app, so only a failure is reported back to the page. */
export const runInstanceSelection = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getSignal" | "nativeBridge"
  >,
  request: MobileSelectInstanceBridgeRequest,
  target: Extract<MobileBrowserWebViewSurface, "main" | "auth">,
): void => {
  if (deps.nativeBridge.isInstanceSelectionInFlight) {
    dispatchInstanceSelectionFailure(
      deps,
      request.requestId,
      "Another server switch is already in progress",
      target,
    );
    return;
  }
  const signal = deps.getSignal();
  deps.nativeBridge.isInstanceSelectionInFlight = true;
  void runBoundaryEffect(
    selectInstance({
      deps,
      origin: request.origin,
      context: "Switch the mobile app to another Memex instance",
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          const error = Cause.squash(cause);
          dispatchInstanceSelectionFailure(
            deps,
            request.requestId,
            error instanceof Error
              ? error.message
              : "Could not switch the Memex server",
            target,
          );
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          deps.nativeBridge.isInstanceSelectionInFlight = false;
        }),
      ),
    ),
  );
};
/** Return to the default deployment from the main web view failure screen. */
export const switchToDefaultInstance = (
  deps: Pick<WelcomeScreenContext, "services" | "getInputs">,
) =>
  selectInstance({
    deps,
    origin: null,
    context:
      "Return the mobile app to the default deployment after a load failure",
  });
