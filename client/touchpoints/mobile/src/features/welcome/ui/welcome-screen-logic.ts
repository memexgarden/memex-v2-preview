import type { StatusBarStyle } from "expo-status-bar";
import type {
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewNavigation,
  WebViewNavigationEvent,
  WebViewMessageEvent,
  WebViewOpenWindowEvent,
  WebViewRenderProcessGoneEvent,
} from "react-native-webview/lib/WebViewTypes";
import { Logic } from "@app/common/features/core/logic/logic";
import { buildWebViewPreloadScript } from "./webview-preload-script";
import {
  type MobileOAuthBridgeRequest,
  type MobileOAuthBridgeResult,
} from "@app/common/features/auth/mobile-oauth-bridge";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { getMemexInstanceDisplayName } from "@app/common/features/self-hosting/endpoints";
import {
  type MobileBrowserNavigationStateMessage,
  type MobileImageFullscreenRequestMessage,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { type SupportedMobileOAuthProvider } from "./mobile-webview-bridge";
import { isSaveContentInsufficientCreditsErrorCode } from "./mobile-save-url-state";
import {
  buildChildInjectedJavaScriptBeforeContentLoaded,
  buildInjectedJavaScriptBeforeContentLoaded,
  buildNativeSafeAreaInsetScript,
  buildOriginGuardedScript,
  FeaturebaseJwtRequestState,
  getFailedPageOpenTarget,
  getMobileBrowserUserAgentForUrl,
  isSameOriginAsDashboard,
  MOBILE_SAVE_URL_SENT_PILL_MS,
  MobileBrowserWebViewSurface,
  MobileSharedPayloadItem,
  SaveUrlRequestState,
} from "../utils/screen-helpers";
import { createWelcomeScreenInitialState } from "./welcome-screen-launch";
import type {
  WelcomeScreenLogicDeps,
  WelcomeScreenLogicProps,
  WelcomeScreenState,
  WelcomeScreenOperationBase,
  WelcomeScreenReactionSnapshot,
  ForwardedImageShare,
} from "./welcome-screen-state";
import { setImageFullscreenState } from "./welcome-screen-state-updates";
import {
  getHostEnvironment,
  getMainHostEnvironment,
  getMobileContentScriptRuntimeVersion,
  getMobileDashboardUrl,
  isIosPlatform,
  isNativeDesktop,
} from "./native-session-values";
import {
  syncNativeSafeAreaInsetToWebViews,
  syncShellThemeToWebViews,
} from "./web-view-surface-scripts";
import { switchToDefaultInstance } from "./native-bridge-requests";
import { createWelcomeScreenSessions } from "./welcome-screen-sessions";
import {
  readReactionSnapshot,
  runStateReactions,
  scheduleStateReactions,
} from "./welcome-screen-reactions";
import {
  cleanupTransientRequests,
  armSaveUrlRequestTimeout,
  failQueuedNativeShareSaveRequest,
  handleSaveUrlRequestFailure,
  markSaveUrlRequestSent,
  registerSaveUrlRequest,
  requestFeaturebaseJwtToken,
  resumeSaveQueue,
  returnToDashboardFromSaveFailure,
  returnToDashboardFromSaveOverlay,
  scheduleSaveUrlSentPillDismiss,
  showSaveUrlSentPill,
  syncSaveQueueSession,
} from "./save-url-requests";
import {
  handleSidebarNavigationStateChange,
  handleSidebarOpenWindow,
  handleSidebarShouldStartLoad,
  handleSidebarWebViewLoadStart,
  handleSidebarWebViewMessage,
  handleSidebarWebViewRenderProcessGone,
} from "./sidebar-web-view-events";
import {
  ensureInitialShareDashboardReturnState,
  handleCurrentWebViewUrlChange,
  handleNativeShareIntentChange,
  openDashboardForForwardedShareFiles,
  openSharedUrlImmediately,
  runNativeShareIntentHandling,
  showSharedFilePreparationLoader,
} from "./native-share-intent";
import {
  connectSaveQueue,
  retryQueuedSave,
} from "./link-save-queue-connection";
import {
  createSaveUrlTopUpTask,
  retryFailedSaveUrlRequest,
  runSaveUrlSupportTask,
} from "./save-url-failure-actions";
import { handleWebViewMessage } from "./main-web-view-messages";
import {
  handleMobileBackNavigationRequest,
  subscribeMobileBackHandler,
} from "./back-navigation";
import {
  handleMainWebViewError,
  handleMainWebViewHttpError,
  handleMainWebViewRenderProcessGone,
  handleNavigationStateChange,
  handleOpenWindow,
  handleWebViewLoadEnd,
} from "./main-web-view-events";
import { handleChildWebViewMessage } from "./child-web-view-messages";
import {
  handleChildNavigationStateChange,
  handleChildOpenWindow,
  handleChildShouldStartLoad,
  handleChildWebViewError,
  handleChildWebViewHttpError,
  handleChildWebViewLoadEnd,
  handleChildWebViewLoadStart,
  handleChildWebViewRenderProcessGone,
  recoverChildWebViewFromInternalXNavigation,
} from "./child-web-view-navigation";
import {
  handleShouldStartLoad,
  handleShouldStartLoadForSurface,
} from "./web-view-load-requests";
import {
  handleAuthShouldStartLoad,
  handleAuthWebViewMessage,
  handleAuthWebViewNavigationStateChange,
  handleAuthWebViewOpenWindow,
} from "./auth-web-view-events";
import {
  handleIncomingOAuthCallbackUrl,
  handleInitialOAuthCallbackParam,
  handleOAuthOverlayCallback,
  handleOAuthOverlayShouldStartLoad,
  handlePendingExternalOAuthCallback,
  subscribeIncomingOAuthCallbacks,
  syncInitialOAuthCallbackUrl,
} from "./native-oauth-callbacks";
import {
  resumePendingOAuthFallback,
  runNativeOAuth,
  runNativeOAuthFallback,
} from "./native-oauth-sign-in";
import {
  closeOAuthOverlay,
  completeNativeOAuthSession,
  dispatchOAuthResult,
  handleOAuthOverlayClose,
  handleOAuthOverlayError,
  navigateWebViewToOAuthCompletion,
} from "./native-oauth-results";
import { saveSharedImageUrlForDashboard } from "./image-share";
import {
  forwardSharedItems,
  getForwardedSharePayload,
  getImageShareAccountId,
  injectForwardedSharePayload,
} from "./forwarded-share-payload";
import {
  releaseSidebarViewWithoutChild,
  sidebarViewUrl,
  syncSidebarPageContext,
} from "./sidebar-view";
import {
  canAnnotateSharedPage,
  finishNativeShareSaveRequest,
  getSavedPageContext,
  handleSavePageReturnToSourceApp,
  openSavedPageReader,
  scheduleNativeShareSaveReturn,
  startNativeShareSaveRequest,
  startPendingSharedSaveRequest,
} from "./native-share-save";
import {
  closeAuthWebView,
  completeAuthWebViewSignIn,
  handleInitialNativeAuthRouting,
  handleMissingChildAuthSession,
  handleNativeAuthSessionBackendMismatch,
  handlePendingAuthRequired,
  hasRecentlyAcceptedAuthSession,
  openAuthWebView,
  requestAuthFromWebViewSurface,
  shouldIgnoreStaleEmptyAuthSessionSync,
  shouldKeepNativeSessionDuringAuthSettle,
  shouldSuppressAuthPromptForNativeSession,
} from "./auth-prompt";
import { logInitialLaunchDiagnostic } from "./share-launch-values";
import {
  loadMobileActionSidebarVisibility,
  updateMobileActionSidebarVisibility,
} from "./action-sidebar-visibility";
import {
  cancelChildWebViewMountFrame,
  closeChildWebView,
  getFailedPageUrl,
  handleChildBackNavigationRequest,
  mountChildWebViewAfterLoadingFrame,
  openFailedPageInBrowser,
  openUrlInChildWebView,
  revealChildPageAfterFirstLoad,
} from "./child-web-view-page";
import {
  clearMainWebViewReadyFallbackTimeout,
  ensureDashboardInMainWebView,
  handleImageFullscreenRequest,
  isMainWebViewOnAuthRoute,
  isMainWebViewOnDashboard,
  openAuthInMainWebView,
  openDashboardInMainWebView,
  openUrlInMainWebView,
} from "./main-web-view-navigation";
import {
  failSavedChildRuntime,
  prepareChildRuntimeForUrl,
  refreshChildContentScriptSourceIfMissing,
  refreshMobileContentScriptForChildUrl,
  releaseMobileContentScriptSource,
} from "./child-content-script-source";
import {
  buildChildNavigationStateForContentScript,
  injectChildContentScriptWhenReady,
  injectMobileContentScriptIntoChildWebView,
  resetChildContentScriptInjectionState,
} from "./child-content-script-injection";
import { captureMobileWebViewError } from "./web-view-error-reports";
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
  handleSidebarWebViewMessage = (event: WebViewMessageEvent) =>
    handleSidebarWebViewMessage(this.ctx, event);
  handleSidebarWebViewLoadStart = (event: WebViewNavigationEvent) =>
    handleSidebarWebViewLoadStart(this.ctx, event);
  handleSidebarNavigationStateChange = (navigationState: WebViewNavigation) =>
    handleSidebarNavigationStateChange(this.ctx, navigationState);
  handleSidebarShouldStartLoad = (request: ShouldStartLoadRequest) =>
    handleSidebarShouldStartLoad(this.ctx, request);
  handleSidebarOpenWindow = (event: WebViewOpenWindowEvent) =>
    handleSidebarOpenWindow(this.ctx, event);
  handleSidebarWebViewRenderProcessGone = (
    event: WebViewRenderProcessGoneEvent,
  ) => handleSidebarWebViewRenderProcessGone(this.ctx, event);
  handleNativeShareIntentChange = () => handleNativeShareIntentChange(this.ctx);
  showSharedFilePreparationLoader = () =>
    showSharedFilePreparationLoader(this.ctx);
  openDashboardForForwardedShareFiles = () =>
    openDashboardForForwardedShareFiles(this.ctx);
  openSharedUrlImmediately = (url: string) =>
    openSharedUrlImmediately(this.ctx, url);
  connectSaveQueue = () => connectSaveQueue(this.ctx);
  retryQueuedSave = (id: string) => retryQueuedSave(this.ctx, id);
  retryFailedSaveUrlRequest = () => retryFailedSaveUrlRequest(this.ctx);
  handleWebViewMessage = (event: WebViewMessageEvent) =>
    handleWebViewMessage(this.ctx, event);
  handleMobileBackNavigationRequest = (
    options: { consumeUnhandled?: boolean } = {},
  ) => handleMobileBackNavigationRequest(this.ctx, options);
  handleWebViewLoadEnd = (event: WebViewNavigationEvent | WebViewErrorEvent) =>
    handleWebViewLoadEnd(this.ctx, event);
  handleNavigationStateChange = (navigationState: WebViewNavigation) =>
    handleNavigationStateChange(this.ctx, navigationState);
  handleOpenWindow = (event: WebViewOpenWindowEvent) =>
    handleOpenWindow(this.ctx, event);
  handleMainWebViewError = (event: WebViewErrorEvent) =>
    handleMainWebViewError(this.ctx, event);
  handleMainWebViewHttpError = (event: WebViewHttpErrorEvent) =>
    handleMainWebViewHttpError(this.ctx, event);
  handleMainWebViewRenderProcessGone = (event: WebViewRenderProcessGoneEvent) =>
    handleMainWebViewRenderProcessGone(this.ctx, event);
  handleChildWebViewMessage = (event: WebViewMessageEvent) =>
    handleChildWebViewMessage(this.ctx, event);
  recoverChildWebViewFromInternalXNavigation = () =>
    recoverChildWebViewFromInternalXNavigation(this.ctx);
  handleChildNavigationStateChange = (navigationState: WebViewNavigation) =>
    handleChildNavigationStateChange(this.ctx, navigationState);
  handleChildWebViewLoadStart = (event: WebViewNavigationEvent) =>
    handleChildWebViewLoadStart(this.ctx, event);
  handleChildWebViewLoadEnd = (
    event: WebViewNavigationEvent | WebViewErrorEvent,
  ) => handleChildWebViewLoadEnd(this.ctx, event);
  handleChildWebViewError = (event: WebViewErrorEvent) =>
    handleChildWebViewError(this.ctx, event);
  handleChildWebViewHttpError = (event: WebViewHttpErrorEvent) =>
    handleChildWebViewHttpError(this.ctx, event);
  handleChildWebViewRenderProcessGone = (
    event: WebViewRenderProcessGoneEvent,
  ) => handleChildWebViewRenderProcessGone(this.ctx, event);
  handleChildShouldStartLoad = (request: ShouldStartLoadRequest) =>
    handleChildShouldStartLoad(this.ctx, request);
  handleChildOpenWindow = (event: WebViewOpenWindowEvent) =>
    handleChildOpenWindow(this.ctx, event);
  handleShouldStartLoadForSurface = (
    request: ShouldStartLoadRequest,
    surface: Exclude<MobileBrowserWebViewSurface, "auth" | "bridge">,
  ) => handleShouldStartLoadForSurface(this.ctx, request, surface);
  handleShouldStartLoad = (request: ShouldStartLoadRequest) =>
    handleShouldStartLoad(this.ctx, request);
  handleAuthWebViewMessage = (event: WebViewMessageEvent) =>
    handleAuthWebViewMessage(this.ctx, event);
  handleAuthWebViewOpenWindow = (event: WebViewOpenWindowEvent) =>
    handleAuthWebViewOpenWindow(this.ctx, event);
  handleAuthWebViewNavigationStateChange = (
    navigationState: WebViewNavigation,
  ) => handleAuthWebViewNavigationStateChange(this.ctx, navigationState);
  handleAuthShouldStartLoad = (request: ShouldStartLoadRequest) =>
    handleAuthShouldStartLoad(this.ctx, request);
  handleOAuthOverlayCallback = (callbackUrl: string) =>
    handleOAuthOverlayCallback(this.ctx, callbackUrl);
  handlePendingExternalOAuthCallback = (callbackUrl: string) =>
    handlePendingExternalOAuthCallback(this.ctx, callbackUrl);
  handleIncomingOAuthCallbackUrl = (callbackUrl: string) =>
    handleIncomingOAuthCallbackUrl(this.ctx, callbackUrl);
  handleOAuthOverlayShouldStartLoad = (request: ShouldStartLoadRequest) =>
    handleOAuthOverlayShouldStartLoad(this.ctx, request);
  runNativeOAuth = (
    request: MobileOAuthBridgeRequest,
    target: MobileBrowserWebViewSurface = "main",
  ) => runNativeOAuth(this.ctx, request, target);
  runNativeOAuthFallback = (params: {
    authorizeUrl: string;
    provider: SupportedMobileOAuthProvider;
  }) => runNativeOAuthFallback(this.ctx, params);
  dispatchOAuthResult = (
    result: MobileOAuthBridgeResult,
    target: MobileBrowserWebViewSurface = "main",
  ) => dispatchOAuthResult(this.ctx, result, target);
  closeOAuthOverlay = (error?: string) => closeOAuthOverlay(this.ctx, error);
  navigateWebViewToOAuthCompletion = (callbackUrl: string) =>
    navigateWebViewToOAuthCompletion(this.ctx, callbackUrl);
  completeNativeOAuthSession = (callbackUrl: string) =>
    completeNativeOAuthSession(this.ctx, callbackUrl);
  handleOAuthOverlayClose = () => handleOAuthOverlayClose(this.ctx);
  handleOAuthOverlayError = (description: string) =>
    handleOAuthOverlayError(this.ctx, description);
  saveSharedImageUrlForDashboard = (
    url: string,
    placeholderId: string,
    share?: ForwardedImageShare,
  ) => saveSharedImageUrlForDashboard(this.ctx, url, placeholderId, share);
  forwardSharedItems = (
    sharedItems: MobileSharedPayloadItem[],
    imageShare: ForwardedImageShare | null = null,
  ) => forwardSharedItems(this.ctx, sharedItems, imageShare);
  scheduleNativeShareSaveReturn = () => scheduleNativeShareSaveReturn(this.ctx);
  finishNativeShareSaveRequest = (params: {
    requestId: string;
    errorMessage?: string;
    errorCode?: string;
    lifecycle?: { request: SaveUrlRequestState; signal: AbortSignal };
  }) => finishNativeShareSaveRequest(this.ctx, params);
  startNativeShareSaveRequest = (url: string) =>
    startNativeShareSaveRequest(this.ctx, url);
  getSavedPageContext = () => getSavedPageContext(this.ctx);
  openSavedPageReader = () => openSavedPageReader(this.ctx);
  canAnnotateSharedPage(state: Readonly<WelcomeScreenState>) {
    return canAnnotateSharedPage(this.ctx, state);
  }
  handleSavePageReturnToSourceApp = () =>
    handleSavePageReturnToSourceApp(this.ctx);
  completeAuthWebViewSignIn = (session: AuthSessionPayload) =>
    completeAuthWebViewSignIn(this.ctx, session);
  hasRecentlyAcceptedAuthSession = () =>
    hasRecentlyAcceptedAuthSession(this.ctx);
  shouldKeepNativeSessionDuringAuthSettle = () =>
    shouldKeepNativeSessionDuringAuthSettle(this.ctx);
  shouldSuppressAuthPromptForNativeSession = (reason?: string) =>
    shouldSuppressAuthPromptForNativeSession(this.ctx, reason);
  shouldIgnoreStaleEmptyAuthSessionSync = (reason?: string) =>
    shouldIgnoreStaleEmptyAuthSessionSync(this.ctx, reason);
  openAuthWebView = (
    reason?: string,
    openerSurface: MobileBrowserWebViewSurface = "main",
  ) => openAuthWebView(this.ctx, reason, openerSurface);
  requestAuthFromWebViewSurface = (
    reason: string | undefined,
    openerSurface: MobileBrowserWebViewSurface,
  ) => requestAuthFromWebViewSurface(this.ctx, reason, openerSurface);
  closeAuthWebView = () => closeAuthWebView(this.ctx);
  scheduleSaveUrlSentPillDismiss = (
    id: string,
    delayMs = MOBILE_SAVE_URL_SENT_PILL_MS,
  ) => scheduleSaveUrlSentPillDismiss(this.ctx, id, delayMs);
  showSaveUrlSentPill = (url: string) => showSaveUrlSentPill(this.ctx, url);
  handleSaveUrlRequestFailure = (params: {
    requestId: string;
    url: string;
    errorMessage: string;
    errorCode?: string;
  }) => handleSaveUrlRequestFailure(this.ctx, params);
  armSaveUrlRequestTimeout = (requestId: string) =>
    armSaveUrlRequestTimeout(this.ctx, requestId);
  markSaveUrlRequestSent = (requestId: string) =>
    markSaveUrlRequestSent(this.ctx, requestId);
  failQueuedNativeShareSaveRequest = (
    requestId: string,
    errorMessage: string,
  ) => failQueuedNativeShareSaveRequest(this.ctx, requestId, errorMessage);
  registerSaveUrlRequest = (params: {
    requestId: string;
    url: string;
    source: SaveUrlRequestState["source"];
    phase: SaveUrlRequestState["phase"];
  }) => registerSaveUrlRequest(this.ctx, params);
  syncSaveQueueSession = () => syncSaveQueueSession(this.ctx);
  resumeSaveQueue = () => resumeSaveQueue(this.ctx);
  requestFeaturebaseJwtToken = () => requestFeaturebaseJwtToken(this.ctx);
  returnToDashboardFromSaveFailure = () =>
    returnToDashboardFromSaveFailure(this.ctx);
  returnToDashboardFromSaveOverlay = () =>
    returnToDashboardFromSaveOverlay(this.ctx);
  updateMobileActionSidebarVisibility = (isVisible: boolean) =>
    updateMobileActionSidebarVisibility(this.ctx, isVisible);
  openUrlInChildWebView = (
    url: string,
    options: {
      savedUrl?: string;
      selectorId?: string;
    } = {},
  ) => openUrlInChildWebView(this.ctx, url, options);
  closeChildWebView = () => closeChildWebView(this.ctx);
  handleChildBackNavigationRequest = () =>
    handleChildBackNavigationRequest(this.ctx);
  openFailedPageInBrowser = () => openFailedPageInBrowser(this.ctx);
  isMainWebViewOnAuthRoute = () => isMainWebViewOnAuthRoute(this.ctx);
  openUrlInMainWebView = (
    requestedUrl: string,
    options: {
      returnToDashboard?: boolean;
    } = {},
  ) => openUrlInMainWebView(this.ctx, requestedUrl, options);
  openDashboardInMainWebView = () => openDashboardInMainWebView(this.ctx);
  openAuthInMainWebView = () => openAuthInMainWebView(this.ctx);
  ensureDashboardInMainWebView = () => ensureDashboardInMainWebView(this.ctx);
  isMainWebViewOnDashboard = () => isMainWebViewOnDashboard(this.ctx);
  handleImageFullscreenRequest = (
    message: MobileImageFullscreenRequestMessage,
  ) => handleImageFullscreenRequest(this.ctx, message);
  refreshMobileContentScriptForChildUrl = (url: string) =>
    refreshMobileContentScriptForChildUrl(this.ctx, url);
  prepareChildRuntimeForUrl = (url: string) =>
    prepareChildRuntimeForUrl(this.ctx, url);
  failSavedChildRuntime = (errorMessage: string) =>
    failSavedChildRuntime(this.ctx, errorMessage);
  resetChildContentScriptInjectionState = () =>
    resetChildContentScriptInjectionState(this.ctx);
  buildChildNavigationStateForContentScript = (
    message: MobileBrowserNavigationStateMessage,
  ) => buildChildNavigationStateForContentScript(this.ctx, message);
  injectMobileContentScriptIntoChildWebView = (
    url: string | null | undefined,
    documentId: string,
  ) => injectMobileContentScriptIntoChildWebView(this.ctx, url, documentId);
  captureMobileWebViewError = (context: string, error: unknown) =>
    captureMobileWebViewError(this.ctx, context, error);
  syncShellThemeToWebViews = () => syncShellThemeToWebViews(this.base);
  /** Return to the default deployment from the main web view failure screen. */
  returnToDefaultInstance = () =>
    this.executeTask("returnToDefaultInstance", () =>
      switchToDefaultInstance(this.ctx),
    );
  private get services() {
    return this.deps.services;
  }
  private get background() {
    return this.currentInputs.background;
  }
  private get globalLogic() {
    return this.deps.globalLogic;
  }
  private get globalState() {
    return this.currentInputs.globalState;
  }
  private get shareIntent() {
    return this.currentInputs.shareIntent;
  }
  private get resetShareIntent() {
    return this.currentInputs.resetShareIntent;
  }
  private get isReady() {
    return this.currentInputs.isReady;
  }
  private get hasShareIntent() {
    return this.currentInputs.hasShareIntent;
  }
  private get searchParams() {
    return this.currentInputs.searchParams;
  }
  private get currentAppUrl() {
    return this.currentInputs.currentAppUrl;
  }
  private get webViewRef() {
    return this.currentInputs.webViewRef;
  }
  private get childWebViewRef() {
    return this.currentInputs.childWebViewRef;
  }
  private get authWebViewRef() {
    return this.currentInputs.authWebViewRef;
  }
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
      this.globalLogic.plugins.auth.subscribe(() => {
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
    this.cleanupTransientRequests();
  }

  private scheduleStateReactions = () => scheduleStateReactions(this.ctx);
  cleanupTransientRequests = () => cleanupTransientRequests(this.ctx);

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

  openSaveUrlTopUp = async () => {
    const task = createSaveUrlTopUpTask(this.ctx);
    if (!task) {
      return;
    }
    return this.executeTask("openSaveUrlTopUp", task);
  };
  openSaveUrlFailureSupport = () =>
    this.executeTask("openSaveUrlSupport", () =>
      runSaveUrlSupportTask(this.ctx),
    );
  handleSaveFeedbackTopUpCredits = () => {
    void this.openSaveUrlTopUp();
  };
  handleSaveFeedbackOpenSupport = () => {
    void this.openSaveUrlFailureSupport();
  };
  closeImageFullscreen = () => {
    setImageFullscreenState(this.base, null);
  };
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
            this.services.nativeRuntime,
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
          preloadScript: `${this.services.nativeRuntime.webBackendConfigScript ?? ""}\n${buildNativeSafeAreaInsetScript(deps.nativeBottomSafeAreaInset)}\n${preloadScript}`,
          hostEnvironment: getMainHostEnvironment(hostEnvironment, instance),
        }),
      );
    const sidebarInjectedJavaScriptBeforeContentLoaded =
      buildOriginGuardedScript(
        new URL(getMobileDashboardUrl(this.base)).origin,
        buildInjectedJavaScriptBeforeContentLoaded({
          preloadScript: `${this.services.nativeRuntime.webBackendConfigScript ?? ""}\n${buildNativeSafeAreaInsetScript(deps.nativeBottomSafeAreaInset)}`,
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
      closeAuthWebView: this.closeAuthWebView,
      closeImageFullscreen: this.closeImageFullscreen,
      currentWebViewUrl: state.currentWebViewUrl,
      failedPageOpenTarget: getFailedPageOpenTarget(
        getFailedPageUrl(this.ctx, state) || "",
        this.services.nativeRuntime.platform,
      ),
      handleAuthWebViewMessage: this.handleAuthWebViewMessage,
      handleAuthShouldStartLoad: this.handleAuthShouldStartLoad,
      handleAuthWebViewOpenWindow: this.handleAuthWebViewOpenWindow,
      handleAuthWebViewNavigationStateChange:
        this.handleAuthWebViewNavigationStateChange,
      handleChildNavigationStateChange: this.handleChildNavigationStateChange,
      handleChildOpenWindow: this.handleChildOpenWindow,
      handleChildShouldStartLoad: this.handleChildShouldStartLoad,
      handleChildWebViewError: this.handleChildWebViewError,
      handleChildWebViewHttpError: this.handleChildWebViewHttpError,
      handleChildWebViewLoadEnd: this.handleChildWebViewLoadEnd,
      handleChildWebViewLoadStart: this.handleChildWebViewLoadStart,
      handleChildWebViewMessage: this.handleChildWebViewMessage,
      handleChildWebViewRenderProcessGone:
        this.handleChildWebViewRenderProcessGone,
      handleChildBackNavigationRequest: this.handleChildBackNavigationRequest,
      handleSavePageReturnToSourceApp: this.handleSavePageReturnToSourceApp,
      handleMainWebViewError: this.handleMainWebViewError,
      handleMainWebViewHttpError: this.handleMainWebViewHttpError,
      handleMainWebViewRenderProcessGone:
        this.handleMainWebViewRenderProcessGone,
      handleNavigationStateChange: this.handleNavigationStateChange,
      handleOAuthOverlayClose: this.handleOAuthOverlayClose,
      handleOAuthOverlayError: this.handleOAuthOverlayError,
      handleOAuthOverlayShouldStartLoad: this.handleOAuthOverlayShouldStartLoad,
      handleOpenWindow: this.handleOpenWindow,
      handleSaveFeedbackOpenSupport: this.handleSaveFeedbackOpenSupport,
      handleSaveFeedbackTopUpCredits: this.handleSaveFeedbackTopUpCredits,
      returnToDashboardFromSaveOverlay: this.returnToDashboardFromSaveOverlay,
      handleShouldStartLoad: this.handleShouldStartLoad,
      handleSidebarNavigationStateChange:
        this.handleSidebarNavigationStateChange,
      handleSidebarOpenWindow: this.handleSidebarOpenWindow,
      handleSidebarShouldStartLoad: this.handleSidebarShouldStartLoad,
      handleSidebarWebViewLoadStart: this.handleSidebarWebViewLoadStart,
      handleSidebarWebViewMessage: this.handleSidebarWebViewMessage,
      handleSidebarWebViewRenderProcessGone:
        this.handleSidebarWebViewRenderProcessGone,
      handleWebViewLoadEnd: this.handleWebViewLoadEnd,
      handleWebViewMessage: this.handleWebViewMessage,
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
      returnToDefaultInstance: this.returnToDefaultInstance,
      mainWebViewUserAgent: getWebViewUserAgent(state.currentWebViewUrl),
      mobileActionSidebarVisible: state.mobileActionSidebarVisible,
      mobileShellBackground,
      mobileShellColorTheme: deps.globalState.colorTheme,
      mobileShellColorThemePreference: deps.globalState.colorThemePreference,
      mobileShellStatusBarStyle,
      oauthOverlayState: state.oauthOverlayState,
      openFailedPageInBrowser: this.openFailedPageInBrowser,
      retryFailedSaveUrlRequest: this.retryFailedSaveUrlRequest,
      returnToDashboardFromSaveFailure: this.returnToDashboardFromSaveFailure,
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
      syncShellThemeToWebViews: this.syncShellThemeToWebViews,
      webViewInjectedJavaScriptBeforeContentLoaded,
    };
  };
}
