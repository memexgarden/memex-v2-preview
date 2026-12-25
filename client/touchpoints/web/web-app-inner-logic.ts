import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { relaySessionToOpenerEffect } from "@/features/auth/ui/hosted-oauth-popup";
import {
  buildXLinkAuthRelayUrl,
  X_LINK_START_QUERY_PARAM,
} from "@/features/auth/types";
import type { NavigateFunction } from "react-router-dom";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { getTotalUsageBalanceMicros } from "@app/common/features/core/utils/billing/usage-balance";
import { isDashboardRootTarget } from "@/features/dashboard/utils/is-forced-mobile-dashboard";
import { MOBILE_DASHBOARD_NAVIGATION_EVENT_NAME } from "@/features/core/utils/open-in-viewer";
import { getDashboardAuthSyncConfig } from "./app/auth-sync-config";
import { getInactiveTwitterBotDashboardViewerState } from "@/features/twitter-bot/types";
import { websiteSessionBackground } from "./website-session";
import { takeTwitterClaimNoticeEffect } from "@/features/auth/utils/take-twitter-claim-notice";
import { openPricingLinkEffect } from "@/features/entitlements/utils/open-pricing-link";
import { runReportedTask } from "./run-reported-task";
import { recoverMissingUserProfile } from "./web-app-missing-user-recovery";
import { getMemexWebRuntimeConfig } from "@/features/core/utils/api-url";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import {
  isAuthLikePath,
  shouldRouteDashboardUserToOnboarding,
  getWebAppInnerBootState,
} from "./web-app-boot-state";
import {
  getAuthRelayKey,
  readPendingDashboardAuthRedirect,
  postMobileAuthStateSync,
  syncMobileAuthSessionEffect,
} from "./web-app-mobile-auth-sync";

type GlobalState = OptionsContextType["globalState"];

export type WebAppInnerLogicInputs = {
  auth: OptionsContextType["bgModules"]["auth"];
  bgModules: Pick<
    OptionsContextType["bgModules"],
    "onboarding" | "errorHandling"
  >;
  globalLogic: Pick<
    OptionsContextType["globalLogic"],
    | "setTwitterBotDashboardViewer"
    | "completeWebsiteAuthentication"
    | "clearWebsiteAuthentication"
    | "setTwitterClaimDashboardNotice"
    | "requestUpgradeFlow"
    | "applyPricingOnboardingCompletion"
  >;
  hasAuthSession: GlobalState["hasAuthSession"];
  loadState: TaskState;
  user: GlobalState["user"];
  pathname: string;
  search: string;
  twitterBotDashboardTid: string | null;
  twitterBotDashboardViewer: GlobalState["twitterBotDashboardViewer"];
  navigate: NavigateFunction;
  /** The route found a stored session and renders during the global load. */
  renderBeforeLoad: boolean;
  /** An account signed out while the app was open. */
  hasAccountLeft: boolean;
};

export type WebAppInnerLogicState = {
  /** Read from storage with `checkedAt`, for the boot state's redirect timeout. */
  pendingDashboardAuthRedirectAt: number | null;
  pendingDashboardAuthRedirectCheckedAt: number;
};

/**
 * Keeps the web app's auth boot in step with the route and the global auth
 * state: resolves the twitter bot viewer, recovers a missing user profile,
 * syncs auth to the native shell, relays auth to the opener, and redirects.
 */
export class WebAppInnerLogic extends Logic<
  { initialInputs: WebAppInnerLogicInputs },
  WebAppInnerLogicState & {
    openPricingState: TaskState;
    openPricingError: string | null;
    twitterClaimNoticeError: boolean;
    takeClaimNoticeState: TaskState;
    takeClaimNoticeError: string | null;
  }
> {
  private hasOpenedPricing = false;
  private hasStartedXLink = false;
  private isReady = false;
  private readonly authRelay = new LatestRequest(() => this.signal);
  private readonly mobileSessionRequest = new LatestRequest(() => this.signal);
  private mobileSessionSync: { userId: string } | null = null;
  private twitterBotViewerRunId = 0;
  private twitterBotViewerInFlightTid: string | null = null;
  private twitterBotViewerSettledTid: string | null = null;
  private readonly recoveryRequest = new LatestRequest(() => this.signal);
  private missingUserRecovery:
    | (Pick<WebAppInnerLogicInputs, "auth" | "globalLogic"> & {
        signal: AbortSignal;
      })
    | null = null;
  private claimNoticeUserId: string | null = null;
  private shouldClearPendingDashboardAuthRedirect = false;

  constructor(deps: { initialInputs: WebAppInnerLogicInputs }) {
    super({
      deps,
      initialState: {
        ...readPendingDashboardAuthRedirect(),
        openPricingState: "pristine",
        openPricingError: null,
        twitterClaimNoticeError: false,
        takeClaimNoticeState: "pristine",
        takeClaimNoticeError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.isReady = true;
    const handleMobileDashboardNavigation = (event: Event): void => {
      this.navigateToMobileDashboardTarget(event);
    };
    window.addEventListener(
      MOBILE_DASHBOARD_NAVIGATION_EVENT_NAME,
      handleMobileDashboardNavigation,
    );
    this.registerCleanup(() => {
      window.removeEventListener(
        MOBILE_DASHBOARD_NAVIGATION_EVENT_NAME,
        handleMobileDashboardNavigation,
      );
    });
    this.syncTwitterBotDashboardViewer();
    this.recoverMissingDashboardUser();
    this.syncMobileAuthState();
    this.handleSignedInUser();
    this.routeDashboardUserToOnboarding();
    this.loadTwitterClaimDashboardNotice();
    this.clearPendingDashboardAuthRedirect();
    void this.openPricingFromUrl();
  }

  protected onInputsChange(previous: WebAppInnerLogicInputs): void {
    const inputs = this.currentInputs;
    const changed = (key: keyof WebAppInnerLogicInputs) =>
      previous[key] !== inputs[key];
    if (
      changed("loadState") ||
      changed("hasAuthSession") ||
      changed("user") ||
      changed("pathname") ||
      changed("search")
    ) {
      this.refreshPendingDashboardAuthRedirect();
    }
    if (!this.isReady) {
      return;
    }

    if (
      changed("auth") ||
      changed("globalLogic") ||
      changed("hasAuthSession") ||
      changed("pathname") ||
      changed("twitterBotDashboardViewer") ||
      changed("twitterBotDashboardTid")
    ) {
      this.syncTwitterBotDashboardViewer();
    }
    if (
      changed("auth") ||
      changed("globalLogic") ||
      changed("hasAuthSession") ||
      changed("loadState") ||
      changed("pathname") ||
      changed("user")
    ) {
      this.recoverMissingDashboardUser();
    }
    if (
      changed("auth") ||
      changed("hasAuthSession") ||
      previous.user?.id !== inputs.user?.id ||
      previous.user?.entitlements !== inputs.user?.entitlements
    ) {
      this.syncMobileAuthState();
    }
    if (
      changed("auth") ||
      changed("user") ||
      getAuthRelayKey(previous) !== getAuthRelayKey(inputs)
    ) {
      this.handleSignedInUser();
    }
    if (
      changed("hasAuthSession") ||
      changed("pathname") ||
      changed("navigate") ||
      changed("user")
    ) {
      this.routeDashboardUserToOnboarding();
    }
    if (
      changed("globalLogic") ||
      changed("hasAuthSession") ||
      changed("pathname") ||
      changed("user")
    ) {
      this.loadTwitterClaimDashboardNotice();
    }
    this.clearPendingDashboardAuthRedirect();
    void this.openPricingFromUrl();
  }

  private async openPricingFromUrl(): Promise<void> {
    const { user, search, pathname, globalLogic, bgModules } =
      this.currentInputs;
    if (
      (pathname !== "/dashboard" && !pathname.startsWith("/dashboard/")) ||
      new URLSearchParams(search).get("pricing") !== "1"
    ) {
      this.hasOpenedPricing = false;
      return;
    }
    if (this.signal.aborted || this.hasOpenedPricing || !user) return;

    this.hasOpenedPricing = true;
    await this.executeTask("openPricing", () =>
      openPricingLinkEffect({
        search,
        globalLogic,
        bgModules,
        getSignal: () => this.signal,
        isCurrentPage: () =>
          this.currentInputs.pathname === pathname &&
          this.currentInputs.search === search,
      }),
    );
  }

  private navigateToMobileDashboardTarget(event: Event): void {
    const detail = (
      event as CustomEvent<{
        url?: unknown;
      }>
    ).detail;
    if (typeof detail?.url !== "string") {
      return;
    }
    try {
      const target = new URL(detail.url, window.location.origin);
      if (target.origin !== window.location.origin) {
        return;
      }
      this.currentInputs.navigate(
        `${target.pathname}${target.search}${target.hash}`,
      );
    } catch {
      return;
    }
  }

  private syncTwitterBotDashboardViewer(): void {
    const {
      auth,
      globalLogic,
      hasAuthSession,
      pathname,
      twitterBotDashboardTid,
    } = this.currentInputs;
    const twitterBotDashboardViewer =
      this.currentInputs.twitterBotDashboardViewer ??
      getInactiveTwitterBotDashboardViewerState();
    if (
      hasAuthSession === true ||
      !isDashboardRootTarget(pathname) ||
      twitterBotDashboardTid == null
    ) {
      this.twitterBotViewerRunId += 1;
      this.twitterBotViewerInFlightTid = null;
      this.twitterBotViewerSettledTid = null;
      if (twitterBotDashboardViewer.status !== "inactive") {
        globalLogic.setTwitterBotDashboardViewer(
          getInactiveTwitterBotDashboardViewerState(),
        );
      }
      return;
    }
    // A lookup for this tid is running, or already settled (including an
    // error): do not restart it, or its own state writes would loop.
    if (
      this.twitterBotViewerInFlightTid === twitterBotDashboardTid ||
      this.twitterBotViewerSettledTid === twitterBotDashboardTid
    ) {
      return;
    }
    const currentViewerState = twitterBotDashboardViewer;
    const hasResolvedViewerState =
      currentViewerState.status === "active" ||
      currentViewerState.status === "claimed" ||
      currentViewerState.status === "not-found";
    const needsTwitterProfileHydration =
      (currentViewerState.status === "active" ||
        currentViewerState.status === "claimed") &&
      currentViewerState.twitterProfile == null;
    if (
      currentViewerState.requestedTid === twitterBotDashboardTid &&
      hasResolvedViewerState &&
      !needsTwitterProfileHydration
    ) {
      return;
    }
    this.twitterBotViewerRunId += 1;
    const runId = this.twitterBotViewerRunId;
    this.twitterBotViewerInFlightTid = twitterBotDashboardTid;
    this.twitterBotViewerSettledTid = null;
    const settle = () => {
      this.twitterBotViewerInFlightTid = null;
      this.twitterBotViewerSettledTid = twitterBotDashboardTid;
    };
    if (
      currentViewerState.status !== "loading" ||
      currentViewerState.requestedTid !== twitterBotDashboardTid
    ) {
      globalLogic.setTwitterBotDashboardViewer({
        status: "loading",
        requestedTid: twitterBotDashboardTid,
        twitterHandle: twitterBotDashboardTid,
        isReadOnly: true as const,
      });
    }
    void auth
      .resolveTwitterBotDashboardViewer({
        tid: twitterBotDashboardTid,
      })
      .then((viewerState) => {
        if (runId !== this.twitterBotViewerRunId || this.signal.aborted) {
          return;
        }
        settle();
        globalLogic.setTwitterBotDashboardViewer({
          ...viewerState,
          requestedTid: twitterBotDashboardTid,
        });
      })
      .catch((error: unknown) => {
        if (runId !== this.twitterBotViewerRunId || this.signal.aborted) {
          return;
        }
        settle();
        console.error("Failed to resolve twitter bot dashboard viewer", error);
        globalLogic.setTwitterBotDashboardViewer({
          status: "error",
          requestedTid: twitterBotDashboardTid,
          twitterHandle: twitterBotDashboardTid,
          isReadOnly: true,
          message:
            error instanceof Error
              ? error.message
              : "Unknown twitter bot dashboard viewer error",
        });
      });
  }

  /** Signs out a session whose user profile never appears, so boot cannot hang. */
  private recoverMissingDashboardUser(): void {
    const {
      auth,
      bgModules,
      globalLogic,
      hasAuthSession,
      loadState,
      pathname,
      user,
    } = this.currentInputs;
    if (
      (!isDashboardRootTarget(pathname) && !isAuthLikePath(pathname)) ||
      loadState !== "success" ||
      hasAuthSession !== true ||
      user != null ||
      typeof auth.getCurrentUser !== "function"
    ) {
      this.missingUserRecovery = null;
      this.recoveryRequest.cancel();
      return;
    }
    const signal = this.signal;
    if (
      this.missingUserRecovery?.signal === signal &&
      this.missingUserRecovery.auth === auth &&
      this.missingUserRecovery.globalLogic === globalLogic
    ) {
      return;
    }
    const recovery = { auth, globalLogic, signal };
    this.missingUserRecovery = recovery;
    void runReportedTask({
      deps: this.deps,
      errorHandling: bgModules.errorHandling,
      name: "recoverMissingUser",
      signal: this.recoveryRequest.start(),
      work: recoverMissingUserProfile({ auth, globalLogic }),
    }).then(() => {
      if (this.missingUserRecovery === recovery) {
        this.missingUserRecovery = null;
      }
    });
  }

  private syncMobileAuthState(): void {
    const { auth, bgModules, hasAuthSession, user } = this.currentInputs;
    if (
      typeof window === "undefined" ||
      hasAuthSession == null ||
      (hasAuthSession && !user)
    ) {
      return;
    }
    const entitlements = user?.entitlements ?? null;
    postMobileAuthStateSync({
      windowObject: window,
      hasAuthSession,
      userId: user?.id ?? null,
      remainingUsageBalanceMicros:
        entitlements != null
          ? getTotalUsageBalanceMicros(entitlements)
          : undefined,
    });
    if (!hasAuthSession || !user) {
      this.mobileSessionSync = null;
      this.mobileSessionRequest.cancel();
      return;
    }
    if (this.mobileSessionSync?.userId === user.id) {
      return;
    }
    const sync = { userId: user.id };
    this.mobileSessionSync = sync;
    void runReportedTask({
      deps: this.deps,
      errorHandling: bgModules.errorHandling,
      name: "syncMobileAuthSession",
      signal: this.mobileSessionRequest.start(),
      work: syncMobileAuthSessionEffect({ auth, windowObject: window }),
    }).then((completed) => {
      if (!completed && this.mobileSessionSync === sync) {
        this.mobileSessionSync = null;
      }
    });
  }

  private handleSignedInUser(): void {
    const { auth, bgModules, user, search, pathname, hasAuthSession } =
      this.currentInputs;
    // Only the present account and request can send a session to the opener.
    this.authRelay.cancel();
    if (!user) {
      return;
    }
    if (typeof window !== "undefined") {
      this.clearStoredDashboardAuthRedirect();
    }
    const xLinkRequestId = new URLSearchParams(search).get(
      X_LINK_START_QUERY_PARAM,
    );
    if (xLinkRequestId && hasAuthSession === true) {
      this.startXLink(xLinkRequestId);
      return;
    }
    const authSyncConfig = getDashboardAuthSyncConfig({
      search,
      pathname,
      hasUser: hasAuthSession === true,
    });
    if (!authSyncConfig.shouldHandleAuthRelay) {
      return;
    }
    void runReportedTask({
      deps: this.deps,
      errorHandling: bgModules.errorHandling,
      name: "relayAuthSession",
      signal: this.authRelay.start(),
      work: relaySessionToOpenerEffect({
        auth,
        browserWindow: window,
        errorHandling: bgModules.errorHandling,
        requestId: authSyncConfig.requestId!,
        navigate: this.currentInputs.navigate,
      }),
    });
  }

  /**
   * Settings opens this page to link X (also from the extension). Starting
   * the link here lets this page's auth client take the callback; the relay
   * page it returns to sends the session to the opener.
   */
  private startXLink(requestId: string): void {
    if (this.hasStartedXLink || typeof window === "undefined") {
      return;
    }
    this.hasStartedXLink = true;
    void this.currentInputs.auth
      .linkOAuthIdentity("twitter", {
        redirectTo: buildXLinkAuthRelayUrl(
          new URL("/dashboard", window.location.origin).href,
          requestId,
        ),
      })
      .catch((error) => {
        console.error("Starting the X link failed", error);
      });
  }

  private routeDashboardUserToOnboarding(): void {
    const { hasAuthSession, pathname, navigate, search, user } =
      this.currentInputs;
    const params = new URLSearchParams(search);
    const instance = getMemexWebRuntimeConfig();
    if (
      !isDashboardRootTarget(pathname) ||
      params.get("pricing") === "1" ||
      (params.get("settings") === "admin" &&
        instance != null &&
        instance.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN) ||
      hasAuthSession !== true ||
      !shouldRouteDashboardUserToOnboarding(user)
    ) {
      return;
    }
    navigate("/get-started", { replace: true });
  }

  private loadTwitterClaimDashboardNotice(): void {
    const { auth, bgModules, globalLogic, hasAuthSession, pathname, user } =
      this.currentInputs;
    this.setState({ twitterClaimNoticeError: false });
    if (
      typeof window === "undefined" ||
      !isDashboardRootTarget(pathname) ||
      hasAuthSession !== true ||
      user == null ||
      globalLogic == null
    ) {
      return;
    }
    const { signal } = this;
    // The read deletes the stored notice, so only another account drops it.
    const isCurrent = () =>
      !signal.aborted && this.currentInputs.user?.id === user.id;
    // Another account starts its own read. The same account waits for its own.
    if (this.claimNoticeUserId !== user.id) {
      this.claimNoticeUserId = user.id;
      this.setState({ takeClaimNoticeState: "pristine" });
    }
    void this.executeTask("takeClaimNotice", () =>
      takeTwitterClaimNoticeEffect({
        auth,
        errorHandling: bgModules.errorHandling,
        onNotice: (notice) => {
          if (!isCurrent() || notice == null) return;
          this.currentInputs.globalLogic?.setTwitterClaimDashboardNotice(
            notice,
          );
        },
      }).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            if (!isCurrent()) return;
            if (!isDashboardRootTarget(this.currentInputs.pathname)) return;
            this.setState({ twitterClaimNoticeError: true });
          }),
        ),
      ),
    );
  }

  /** Clears the stored redirect when the boot state starts asking for it. */
  private clearPendingDashboardAuthRedirect(): void {
    const shouldClear = getWebAppInnerBootState(
      this.currentInputs,
      this.state,
    ).clearPendingDashboardAuthRedirect;
    const startedAsking =
      shouldClear && !this.shouldClearPendingDashboardAuthRedirect;
    this.shouldClearPendingDashboardAuthRedirect = shouldClear;
    if (!startedAsking || typeof window === "undefined") {
      return;
    }
    this.clearStoredDashboardAuthRedirect();
  }

  private clearStoredDashboardAuthRedirect(): void {
    websiteSessionBackground.clearDashboardAuthRedirectPending();
    this.refreshPendingDashboardAuthRedirect();
    this.shouldClearPendingDashboardAuthRedirect = getWebAppInnerBootState(
      this.currentInputs,
      this.state,
    ).clearPendingDashboardAuthRedirect;
  }

  /** Re-reads the pending redirect; the time only matters while one is pending. */
  private refreshPendingDashboardAuthRedirect(): void {
    const next = readPendingDashboardAuthRedirect();
    if (
      next.pendingDashboardAuthRedirectAt == null &&
      this.state.pendingDashboardAuthRedirectAt == null
    ) {
      return;
    }
    this.setState(next);
  }
}
