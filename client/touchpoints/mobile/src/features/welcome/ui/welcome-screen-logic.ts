import type { StatusBarStyle } from "expo-status-bar";
import { Logic } from "@app/common/features/core/logic/logic";
import { buildWebViewPreloadScript } from "./webview-preload-script";
import { getMemexInstanceDisplayName } from "@app/common/features/self-hosting/endpoints";
import { isSaveContentInsufficientCreditsErrorCode } from "./mobile-save-url-state";
import {
  buildChildInjectedJavaScriptBeforeContentLoaded,
  buildInjectedJavaScriptBeforeContentLoaded,
  buildNativeSafeAreaInsetScript,
  buildOriginGuardedScript,
} from "../utils/web-view-injected-scripts";
import {
  getFailedPageOpenTarget,
  isSameOriginAsDashboard,
} from "../utils/web-view-urls";
import { getMobileBrowserUserAgentForUrl } from "../utils/browser-user-agent";
import { createWelcomeScreenInitialState } from "./welcome-screen-launch";
import type {
  WelcomeScreenLogicDeps,
  WelcomeScreenLogicProps,
  WelcomeScreenState,
  WelcomeScreenOperationBase,
} from "./welcome-screen-state";
import {
  getHostEnvironment,
  getMainHostEnvironment,
  getMobileContentScriptRuntimeVersion,
  getMobileDashboardUrl,
  isIosPlatform,
} from "./native-session-values";
import { syncNativeSafeAreaInsetToWebViews } from "./web-view-surface-scripts";
import { createWelcomeScreenSessions } from "./welcome-screen-sessions";
import {
  createWelcomeScreenOperations,
  type WelcomeScreenOperations,
} from "./welcome-screen-operations";
import {
  readReactionSnapshot,
  runStateReactions,
  scheduleStateReactions,
} from "./welcome-screen-reactions";
import { cleanupTransientRequests } from "./save-url-requests";
import { runNativeShareIntentHandling } from "./native-share-intent";
import { connectSaveQueue } from "./link-save-queue-connection";
import { subscribeMobileBackHandler } from "./back-navigation";
import { subscribeIncomingOAuthCallbacks } from "./native-oauth-callbacks";
import { resumePendingOAuthFallback } from "./native-oauth-sign-in";
import {
  getForwardedSharePayload,
  getImageShareAccountId,
} from "./forwarded-share-payload";
import { sidebarViewUrl } from "./sidebar-view";
import { logInitialLaunchDiagnostic } from "./share-launch-values";
import { loadMobileActionSidebarVisibility } from "./action-sidebar-visibility";
import {
  cancelChildWebViewMountFrame,
  getFailedPageUrl,
} from "./child-web-view-page";
// A test imports this type from here.
export type { WelcomeScreenLogicDependencies } from "./welcome-screen-state";

export class WelcomeScreenLogic extends Logic<
  WelcomeScreenLogicDeps & { initialInputs: WelcomeScreenLogicProps },
  WelcomeScreenState
> {
  /** The live state that the extracted operations read and write. */
  private readonly base: WelcomeScreenOperationBase = {
    services: this.deps.services,
    globalLogic: this.deps.globalLogic,
    getInputs: () => this.currentInputs,
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    getSignal: () => this.signal,
    registerCleanup: (cleanup) => this.registerCleanup(cleanup),
  };
  /** The operation base and the private values of each part of the screen. */
  private readonly ctx = {
    base: this.base,
    ...createWelcomeScreenSessions(this.signal),
  };
  /**
   * The operations of the screen, made once. The view model handlers come
   * from here, so each one keeps its identity for the life of the Logic.
   */
  readonly operations: WelcomeScreenOperations = createWelcomeScreenOperations({
    ctx: this.ctx,
    runTask: (name, task) => this.executeTask(name, task),
  });
  // The saved page screen in index.tsx takes these from the Logic.
  ensureDashboardInMainWebView = this.operations.ensureDashboardInMainWebView;
  retryQueuedSave = this.operations.retryQueuedSave;
  resumeSaveQueue = this.operations.resumeSaveQueue;
  canAnnotateSharedPage = this.operations.canAnnotateSharedPage;
  getSavedPageContext = this.operations.getSavedPageContext;
  openSavedPageReader = this.operations.openSavedPageReader;
  retryFailedSaveUrlRequest = this.operations.retryFailedSaveUrlRequest;
  constructor(
    deps: WelcomeScreenLogicDeps & {
      initialInputs: WelcomeScreenLogicProps;
    },
  ) {
    super({
      deps,
      initialState: createWelcomeScreenInitialState(deps),
    });
  }

  protected async onInitialize(): Promise<void> {
    this.registerCleanup(connectSaveQueue(this.ctx));
    logInitialLaunchDiagnostic(this.ctx);
    this.registerCleanup(subscribeIncomingOAuthCallbacks(this.ctx));
    this.registerCleanup(subscribeMobileBackHandler(this.ctx));
    this.registerCleanup(loadMobileActionSidebarVisibility(this.ctx));
    this.registerCleanup(() => cancelChildWebViewMountFrame(this.ctx));
    this.registerCleanup(this.subscribe(this.scheduleStateReactions));
    this.ctx.share.shareAccountId = getImageShareAccountId(this.ctx);
    this.registerCleanup(
      this.deps.globalLogic.plugins.auth.subscribe(() => {
        const accountId = getImageShareAccountId(this.ctx);
        if (accountId !== this.ctx.share.shareAccountId) {
          this.ctx.share.shareAccountId = accountId;
          this.ctx.share.shareAccountGeneration++;
        }
        this.scheduleStateReactions();
      }),
    );

    const snapshot = readReactionSnapshot(this.ctx);
    this.ctx.reactions.reactionSnapshot = snapshot;
    runStateReactions(this.ctx, null, snapshot);
    void resumePendingOAuthFallback(this.ctx, this.signal);
  }

  protected async onCleanup(): Promise<void> {
    cleanupTransientRequests(this.ctx);
  }

  private scheduleStateReactions = () => scheduleStateReactions(this.ctx);

  protected onInputsChange(previous: WelcomeScreenLogicProps): void {
    const inputs = this.currentInputs;
    if (
      previous.currentAppUrl !== inputs.currentAppUrl ||
      previous.hasShareIntent !== inputs.hasShareIntent ||
      previous.isReady !== inputs.isReady ||
      previous.resetShareIntent !== inputs.resetShareIntent ||
      previous.searchParams.dataUrl !== inputs.searchParams.dataUrl ||
      previous.searchParams.oauthCallbackUrl !==
        inputs.searchParams.oauthCallbackUrl ||
      previous.shareIntent !== inputs.shareIntent ||
      previous.windowDimensions.height !== inputs.windowDimensions.height ||
      previous.windowDimensions.width !== inputs.windowDimensions.width
    ) {
      runNativeShareIntentHandling(this.ctx);
    }
    if (
      previous.nativeBottomSafeAreaInset !== inputs.nativeBottomSafeAreaInset
    ) {
      syncNativeSafeAreaInsetToWebViews(this.base);
    }
    this.scheduleStateReactions();
  }

  getViewModel = (
    deps: Omit<
      WelcomeScreenLogicProps,
      "webViewRef" | "childWebViewRef" | "authWebViewRef" | "sidebarWebViewRef"
    >,
    state: Readonly<WelcomeScreenState>,
  ) => {
    const tokens = deps.tokens;
    const mobileShellBackground = tokens.background;
    const mobileShellStatusBarStyle: StatusBarStyle =
      deps.globalState.colorTheme === "dark" ? "light" : "dark";
    const hostEnvironment = getHostEnvironment(
      this.base,
      deps.windowDimensions,
    );
    const isNativeDesktop = hostEnvironment.deviceType === "desktop";
    const instance = deps.background.mobileInstance?.getInstance();
    const buildPreload = (sharedPayload?: unknown) =>
      buildWebViewPreloadScript({
        backgroundColor: mobileShellBackground,
        colorTheme: deps.globalState.colorTheme,
        storageStatements:
          deps.background.welcome.buildWebViewPreloadStorageStatements({
            sharedPayload,
            colorThemePreference: deps.globalState.colorThemePreference,
          }),
      });
    const preloadScript = buildPreload(
      getForwardedSharePayload(this.ctx, state),
    );
    const getWebViewUserAgent = (url: string | null | undefined) =>
      isNativeDesktop
        ? undefined
        : getMobileBrowserUserAgentForUrl(
            url,
            hostEnvironment.deviceType === "tablet" ? "tablet" : "phone",
            this.deps.services.nativeRuntime,
          );
    const childInjectedJavaScriptBeforeContentLoaded =
      state.childWebViewState != null &&
      state.shouldMountChildWebView &&
      state.mobileActionSidebarVisible != null &&
      deps.globalState.hasLoadedStoredColorTheme
        ? buildChildInjectedJavaScriptBeforeContentLoaded({
            // The website gets the theme, never the shared items.
            preloadScript: buildPreload(),
            mobileContentScriptRuntimeVersion:
              getMobileContentScriptRuntimeVersion(this.base, state),
            savedUrl: state.childWebViewState.savedUrl,
            forceInitialSidebarOpen: true,
            hostEnvironment,
            forceDesktopSidebarLayout: isNativeDesktop,
          })
        : "";
    // The main view and the auth modal can navigate to other sites; the
    // backend config, shared items and instance stay on Memex's origin.
    const webViewInjectedJavaScriptBeforeContentLoaded =
      buildOriginGuardedScript(
        new URL(getMobileDashboardUrl(this.base)).origin,
        buildInjectedJavaScriptBeforeContentLoaded({
          preloadScript: `${this.deps.services.nativeRuntime.webBackendConfigScript ?? ""}\n${buildNativeSafeAreaInsetScript(deps.nativeBottomSafeAreaInset)}\n${preloadScript}`,
          hostEnvironment: getMainHostEnvironment(hostEnvironment, instance),
        }),
      );
    const sidebarInjectedJavaScriptBeforeContentLoaded =
      buildOriginGuardedScript(
        new URL(getMobileDashboardUrl(this.base)).origin,
        buildInjectedJavaScriptBeforeContentLoaded({
          preloadScript: `${this.deps.services.nativeRuntime.webBackendConfigScript ?? ""}\n${buildNativeSafeAreaInsetScript(deps.nativeBottomSafeAreaInset)}`,
          hostEnvironment,
          forceDesktopSidebarLayout: isNativeDesktop,
        }),
      );
    // A self-hosted instance that does not load offers the way back to the default deployment.
    const defaultInstanceHost =
      instance?.selectedOrigin != null &&
      state.mainWebViewError != null &&
      isSameOriginAsDashboard(
        state.mainWebViewError.url,
        getMobileDashboardUrl(this.base),
      )
        ? getMemexInstanceDisplayName(instance.defaultOrigin)
        : null;

    return {
      authWebViewState: state.authWebViewState,
      childInjectedJavaScriptBeforeContentLoaded:
        childInjectedJavaScriptBeforeContentLoaded,
      childWebViewRuntimeKey: state.childWebViewState
        ? `${state.childWebViewState.url}:${state.childWebViewState.reloadKey}`
        : undefined,
      childWebViewState: state.childWebViewState,
      childWebViewUserAgent: getWebViewUserAgent(state.childWebViewState?.url),
      closeAuthWebView: this.operations.closeAuthWebView,
      closeImageFullscreen: this.operations.closeImageFullscreen,
      currentWebViewUrl: state.currentWebViewUrl,
      failedPageOpenTarget: getFailedPageOpenTarget(
        getFailedPageUrl(this.ctx, state) || "",
        this.deps.services.nativeRuntime.platform,
      ),
      handleAuthWebViewMessage: this.operations.handleAuthWebViewMessage,
      handleAuthShouldStartLoad: this.operations.handleAuthShouldStartLoad,
      handleAuthWebViewOpenWindow: this.operations.handleAuthWebViewOpenWindow,
      handleAuthWebViewNavigationStateChange:
        this.operations.handleAuthWebViewNavigationStateChange,
      handleChildNavigationStateChange:
        this.operations.handleChildNavigationStateChange,
      handleChildOpenWindow: this.operations.handleChildOpenWindow,
      handleChildShouldStartLoad: this.operations.handleChildShouldStartLoad,
      handleChildWebViewError: this.operations.handleChildWebViewError,
      handleChildWebViewHttpError: this.operations.handleChildWebViewHttpError,
      handleChildWebViewLoadEnd: this.operations.handleChildWebViewLoadEnd,
      handleChildWebViewLoadStart: this.operations.handleChildWebViewLoadStart,
      handleChildWebViewMessage: this.operations.handleChildWebViewMessage,
      handleChildWebViewRenderProcessGone:
        this.operations.handleChildWebViewRenderProcessGone,
      handleChildBackNavigationRequest:
        this.operations.handleChildBackNavigationRequest,
      handleSavePageReturnToSourceApp:
        this.operations.handleSavePageReturnToSourceApp,
      handleMainWebViewError: this.operations.handleMainWebViewError,
      handleMainWebViewHttpError: this.operations.handleMainWebViewHttpError,
      handleMainWebViewRenderProcessGone:
        this.operations.handleMainWebViewRenderProcessGone,
      handleNavigationStateChange: this.operations.handleNavigationStateChange,
      handleOAuthOverlayClose: this.operations.handleOAuthOverlayClose,
      handleOAuthOverlayError: this.operations.handleOAuthOverlayError,
      handleOAuthOverlayShouldStartLoad:
        this.operations.handleOAuthOverlayShouldStartLoad,
      handleOpenWindow: this.operations.handleOpenWindow,
      handleSaveFeedbackOpenSupport:
        this.operations.handleSaveFeedbackOpenSupport,
      handleSaveFeedbackTopUpCredits:
        this.operations.handleSaveFeedbackTopUpCredits,
      returnToDashboardFromSaveOverlay:
        this.operations.returnToDashboardFromSaveOverlay,
      handleShouldStartLoad: this.operations.handleShouldStartLoad,
      handleSidebarNavigationStateChange:
        this.operations.handleSidebarNavigationStateChange,
      handleSidebarOpenWindow: this.operations.handleSidebarOpenWindow,
      handleSidebarShouldStartLoad:
        this.operations.handleSidebarShouldStartLoad,
      handleSidebarWebViewLoadStart:
        this.operations.handleSidebarWebViewLoadStart,
      handleSidebarWebViewMessage: this.operations.handleSidebarWebViewMessage,
      handleSidebarWebViewRenderProcessGone:
        this.operations.handleSidebarWebViewRenderProcessGone,
      handleWebViewLoadEnd: this.operations.handleWebViewLoadEnd,
      handleWebViewMessage: this.operations.handleWebViewMessage,
      hasChildWebViewState: state.childWebViewState != null,
      isIosPlatform: isIosPlatform(this.base),
      isMainWebViewLoading: state.isMainWebViewLoading,
      isOutOfCreditsSaveFailure:
        state.saveUrlRequestFailureState != null &&
        isSaveContentInsufficientCreditsErrorCode(
          state.saveUrlRequestFailureState.errorCode,
        ),
      imageFullscreenState: state.imageFullscreenState,
      mainWebViewError: state.mainWebViewError,
      defaultInstanceHost,
      returnToDefaultInstance: this.operations.returnToDefaultInstance,
      mainWebViewUserAgent: getWebViewUserAgent(state.currentWebViewUrl),
      mobileActionSidebarVisible: state.mobileActionSidebarVisible,
      mobileShellBackground,
      mobileShellColorTheme: deps.globalState.colorTheme,
      mobileShellColorThemePreference: deps.globalState.colorThemePreference,
      mobileShellStatusBarStyle,
      oauthOverlayState: state.oauthOverlayState,
      openFailedPageInBrowser: this.operations.openFailedPageInBrowser,
      retryFailedSaveUrlRequest: this.operations.retryFailedSaveUrlRequest,
      returnToDashboardFromSaveFailure:
        this.operations.returnToDashboardFromSaveFailure,
      safeAreaEdges: isNativeDesktop
        ? (["left", "right"] as const)
        : (["top", "left", "right"] as const),
      saveFailureButtonBackground: tokens.foreground,
      saveFailureButtonText: tokens.background,
      saveFailureErrorBackground: tokens.muted,
      saveFailureIconBackground: tokens.destructive,
      saveFailureSecondaryBorder: tokens.border,
      saveFailureTextPrimary: tokens.foreground,
      saveFailureTextSecondary: tokens.mutedForeground,
      saveUrlRequestFailureState: state.saveUrlRequestFailureState,
      saveUrlSentPillState: state.saveUrlSentPillState,
      sidebarInjectedJavaScriptBeforeContentLoaded,
      sidebarViewUrl: sidebarViewUrl(this.ctx),
      sidebarWebViewUserAgent: getWebViewUserAgent(sidebarViewUrl(this.ctx)),
      syncShellThemeToWebViews: this.operations.syncShellThemeToWebViews,
      webViewInjectedJavaScriptBeforeContentLoaded,
    };
  };
}
