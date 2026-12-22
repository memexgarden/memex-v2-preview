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
import { LatestRequest } from "@app/common/features/cancellation/latest-request";
import { buildWebViewPreloadScript } from "./webview-preload-script";
import {
  type MobileOAuthBridgeRequest,
  type MobileOAuthBridgeResult,
} from "@app/common/features/auth/mobile-oauth-bridge";
import { MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE } from "@app/common/features/auth/mobile-auth-state-bridge";
import {
  MOBILE_AUTH_REQUIRED_MESSAGE_TYPE,
  MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE,
} from "@app/common/features/auth/mobile-auth-session-bridge";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH,
  MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
  MOBILE_SIDEBAR_READY_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/page-bridge-protocol";
import { MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/mobile-upgrade-bridge";
import { MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/mobile-restore-purchase-bridge";
import { MOBILE_SHARE_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-share/mobile-share-bridge";
import { getMemexInstanceDisplayName } from "@app/common/features/self-hosting/endpoints";
import {
  MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
  MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE,
  MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
  MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
  MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE,
  isMobileShellColorThemeChangedEvent,
  type MobileBrowserNavigationStateMessage,
  type MobileImageFullscreenRequestMessage,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  parseMobileWebViewBridgeMessage,
  shouldOpenUrlInMobileWebViewBrowser,
  type SupportedMobileOAuthProvider,
} from "./mobile-webview-bridge";
import {
  extractFirstHttpUrl,
  getSharedHttpUrlFromShareIntent,
  isSharedImageUrl,
} from "./mobile-share-intent";
import { createMobileDashboardReturnState } from "./mobile-navigation-stack";
import {
  createInitialSharedUrlChildWebViewState,
  isSaveContentInsufficientCreditsErrorCode,
  shouldSkipMobileSharePageTools,
} from "./mobile-save-url-state";
import {
  buildChildInjectedJavaScriptBeforeContentLoaded,
  buildFeaturebaseHelpUrl,
  buildInjectedJavaScriptBeforeContentLoaded,
  buildNativeSafeAreaInsetScript,
  buildOriginGuardedScript,
  createMobileSaveUrlRequestId,
  createMobileSaveUrlTopUpRequestId,
  FeaturebaseJwtRequestState,
  getFailedPageOpenTarget,
  getFirstParamValue,
  getMobileBrowserUserAgentForUrl,
  isHttpUrl,
  isInternalWebViewUrl,
  isMobileSidebarPageUrl,
  isSameOriginAsDashboard,
  isTopFrameNavigation,
  MOBILE_SAVE_URL_SENT_PILL_MS,
  MOBILE_SAVE_URL_TOP_UP_SOURCE,
  MobileBrowserWebViewSurface,
  MobileSharedPayloadItem,
  SaveUrlRequestState,
} from "../utils/screen-helpers";
import { extractForwardableShareItems } from "./shared-file";
import { createWelcomeScreenInitialState } from "./welcome-screen-launch";
import type {
  WelcomeScreenLogicDeps,
  WelcomeScreenLogicProps,
  WelcomeScreenState,
  WelcomeScreenOperationBase,
  WelcomeScreenReactionSnapshot,
  ForwardedImageShare,
} from "./welcome-screen-state";
import {
  setChildRuntimeErrorMessage,
  setChildWebViewState,
  setCurrentWebViewUrl,
  setImageFullscreenState,
  setIsMainWebViewLoading,
  setIsWebViewLoaded,
  setMainWebViewError,
  setNativeShareSavePageLoadingState,
  setPendingSharedSaveUrl,
  setSaveUrlRequestFailureState,
  setSaveUrlSentPillState,
} from "./welcome-screen-state-updates";
import {
  getHostEnvironment,
  getMainHostEnvironment,
  getMobileContentScriptRuntimeVersion,
  getMobileDashboardUrl,
  getNativeApiUrl,
  getRawOAuthCallbackUrl,
  isIosPlatform,
  isNativeDesktop,
} from "./native-session-values";
import {
  syncNativeSafeAreaInsetToWebViews,
  syncShellThemeToWebViews,
} from "./web-view-surface-scripts";
import {
  runNativeRestorePurchase,
  runNativeShare,
  runNativeUpgrade,
  switchToDefaultInstance,
} from "./native-bridge-requests";
import { createWelcomeScreenSessions } from "./welcome-screen-sessions";
import {
  handleTrustedAuthSessionSync,
  handleWebViewMessage,
} from "./main-web-view-messages";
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
  isAuthSessionNavigation,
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
import {
  completeSharedImageUrl,
  saveSharedImageUrlForDashboard,
} from "./image-share";
import {
  forwardSharedItems,
  getForwardedSharePayload,
  getImageShareAccountId,
  injectForwardedSharePayload,
} from "./forwarded-share-payload";
import {
  applySidebarPanelRequest,
  handleSidebarViewReady,
  isTrustedSidebarViewMessage,
  openUrlFromSidebarView,
  relaySidebarMessageToChild,
  releaseSidebarViewWithoutChild,
  resetSidebarView,
  runSidebarSaveUrlRequest,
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
import {
  hasDashboardFileShareIntent,
  initialNativeShareSaveUrl,
  initialNativeShareShouldSkipPageTools,
  initialWebViewUrl,
  logInitialLaunchDiagnostic,
  shareLaunchState,
  shouldLoadInitialMainWebView,
} from "./share-launch-values";
import {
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
  openExternalHttpUrl,
  openUrlInMainWebView,
  refreshDashboardAfterLinkSave,
} from "./main-web-view-navigation";
import {
  failSavedChildRuntime,
  prepareChildRuntimeForUrl,
  refreshChildContentScriptSourceIfMissing,
  refreshMobileContentScriptForChildUrl,
  releaseMobileContentScriptSource,
  startMobileContentScriptCache,
} from "./child-content-script-source";
import {
  buildChildNavigationStateForContentScript,
  injectChildContentScriptWhenReady,
  injectMobileContentScriptIntoChildWebView,
  resetChildContentScriptInjectionState,
} from "./child-content-script-injection";
import {
  captureMobileWebViewError,
  reportWebViewRuntimeError,
} from "./web-view-error-reports";
// A test imports this type from here.
export type { WelcomeScreenLogicDependencies } from "./welcome-screen-state";

export class WelcomeScreenLogic extends Logic<
  WelcomeScreenLogicDeps & { initialInputs: WelcomeScreenLogicProps },
  WelcomeScreenState
> {
  private readonly shareIntentRequest = new LatestRequest(this.signal);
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
  private featurebaseJwtRequests: Record<string, FeaturebaseJwtRequestState> =
    {};
  private lastHandledShareSignature: string | null = null;
  private inFlightFileShare: {
    signature: string;
    signal: AbortSignal;
  } | null = null;
  private lastHandledRouteParamUrl: string | null = null;
  private shareAccountId: string | null = null;
  private didNotifyInitialPresentationReady = false;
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
  private reactionSnapshot: WelcomeScreenReactionSnapshot | null = null;
  private isStateReactionScheduled = false;

  protected async onInitialize(): Promise<void> {
    this.registerCleanup(this.connectSaveQueue());
    logInitialLaunchDiagnostic(this.ctx);
    this.registerCleanup(subscribeIncomingOAuthCallbacks(this.ctx));
    this.registerCleanup(subscribeMobileBackHandler(this.ctx));
    this.registerCleanup(loadMobileActionSidebarVisibility(this.ctx));
    this.registerCleanup(() => cancelChildWebViewMountFrame(this.ctx));
    this.registerCleanup(this.subscribe(this.scheduleStateReactions));
    this.shareAccountId = getImageShareAccountId(this.ctx);
    this.registerCleanup(
      this.globalLogic.plugins.auth.subscribe(() => {
        const accountId = getImageShareAccountId(this.ctx);
        if (accountId !== this.shareAccountId) {
          this.shareAccountId = accountId;
          this.ctx.share.shareAccountGeneration++;
        }
        this.scheduleStateReactions();
      }),
    );

    const snapshot = this.readReactionSnapshot();
    this.reactionSnapshot = snapshot;
    this.runStateReactions(null, snapshot);
    void resumePendingOAuthFallback(this.ctx, this.signal);
  }

  protected async onCleanup(): Promise<void> {
    this.cleanupTransientRequests();
  }

  private readReactionSnapshot = (): WelcomeScreenReactionSnapshot => {
    const authState = this.globalLogic.plugins.auth.state;
    return {
      state: this.state,
      currentAuthSession: authState.currentAuthSession,
      hasAuthSession: authState.hasAuthSession,
      inputs: this.currentInputs,
    };
  };

  /**
   * Runs once after a burst of changes to this Logic's state, the auth
   * session or the inputs, so the reactions see the settled values.
   */
  private scheduleStateReactions = () => {
    if (this.reactionSnapshot == null || this.isStateReactionScheduled) {
      return;
    }
    this.isStateReactionScheduled = true;
    queueMicrotask(() => {
      this.isStateReactionScheduled = false;
      if (this.signal.aborted) {
        return;
      }
      const previous = this.reactionSnapshot;
      const next = this.readReactionSnapshot();
      this.reactionSnapshot = next;
      this.runStateReactions(previous, next);
    });
  };

  /**
   * Each reaction runs when one of the values it depends on changed since the
   * last run, and all of them on the first run. The order carries behaviour.
   */
  private runStateReactions(
    previous: WelcomeScreenReactionSnapshot | null,
    next: WelcomeScreenReactionSnapshot,
  ): void {
    const changed = (
      read: (snapshot: WelcomeScreenReactionSnapshot) => unknown[],
    ): boolean => {
      if (!previous) {
        return true;
      }
      const before = read(previous);
      return read(next).some(
        (value, index) => !Object.is(value, before[index]),
      );
    };

    if (changed((s) => [s.state.currentWebViewUrl])) {
      this.handleCurrentWebViewUrlChange();
    }
    if (
      changed((s) => [
        s.currentAuthSession,
        s.hasAuthSession,
        s.state.pendingSharedSaveUrl,
      ])
    ) {
      startPendingSharedSaveRequest(this.ctx);
      syncSaveQueueSession(this.ctx);
    }
    if (
      changed((s) => [
        s.inputs.currentAppUrl,
        s.inputs.searchParams.oauthCallbackUrl,
      ])
    ) {
      syncInitialOAuthCallbackUrl(this.ctx);
    }
    if (
      changed((s) => [
        s.inputs.hasShareIntent,
        s.inputs.searchParams.dataUrl,
        s.inputs.shareIntent,
        s.inputs.windowDimensions.height,
        s.inputs.windowDimensions.width,
      ])
    ) {
      this.ensureInitialShareDashboardReturnState();
    }
    if (
      changed((s) => [
        s.state.forwardedShareItems,
        s.state.forwardedShareNonce,
        s.state.isWebViewLoaded,
        s.currentAuthSession,
        s.inputs.currentAppUrl,
      ])
    ) {
      injectForwardedSharePayload(this.ctx);
    }
    if (
      changed((s) => [
        s.inputs.currentAppUrl,
        s.inputs.searchParams.oauthCallbackUrl,
        s.state.currentWebViewUrl,
        s.state.isWebViewLoaded,
      ])
    ) {
      handleInitialOAuthCallbackParam(this.ctx);
    }
    if (
      changed((s) => [
        s.currentAuthSession,
        s.state.childDocumentReadyState?.documentId,
        s.state.childDocumentReadyState?.url,
        s.state.childWebViewState?.openedUrl,
        s.state.childWebViewState?.isLoading,
        s.state.childWebViewState?.isRuntimeReady,
        s.state.childWebViewState?.navigationState?.url,
        s.state.childWebViewState?.url,
        s.state.mobileContentScriptManifestRuntimeVersion,
        s.state.mobileContentScriptSource,
      ])
    ) {
      injectChildContentScriptWhenReady(this.ctx);
    }
    if (
      changed((s) => [
        s.state.childWebViewState?.isLoading,
        s.state.childWebViewState?.isRuntimeReady,
      ])
    ) {
      revealChildPageAfterFirstLoad(this.ctx);
    }
    if (
      changed((s) => [
        s.state.childWebViewState,
        s.state.shouldMountChildWebView,
      ])
    ) {
      mountChildWebViewAfterLoadingFrame(this.ctx);
    }
    if (changed((s) => [s.state.childWebViewState == null])) {
      releaseMobileContentScriptSource(this.ctx);
      releaseSidebarViewWithoutChild(this.ctx);
    }
    if (changed((s) => [s.state.childWebViewState])) {
      syncSidebarPageContext(this.ctx);
    }
    if (
      changed((s) => [
        s.state.childWebViewState?.openedUrl,
        s.state.childWebViewState?.navigationState?.url,
        s.state.childWebViewState?.url,
        s.state.mobileContentScriptSource,
        s.state.nativeShareSavePageLoadingState,
      ])
    ) {
      refreshChildContentScriptSourceIfMissing(this.ctx);
    }
    if (changed((s) => [s.currentAuthSession, s.hasAuthSession])) {
      handlePendingAuthRequired(this.ctx);
    }
    if (
      changed((s) => [
        s.currentAuthSession,
        s.hasAuthSession,
        s.state.authWebViewState,
        s.state.currentWebViewUrl,
      ])
    ) {
      handleInitialNativeAuthRouting(this.ctx);
    }
    if (changed((s) => [s.currentAuthSession])) {
      handleNativeAuthSessionBackendMismatch(this.ctx);
    }
    if (
      changed((s) => [
        s.currentAuthSession,
        s.hasAuthSession,
        s.state.childWebViewState,
      ])
    ) {
      handleMissingChildAuthSession(this.ctx);
    }
    if (
      changed((s) => [
        s.inputs.globalState.colorTheme,
        s.inputs.globalState.colorThemePreference,
      ])
    ) {
      syncShellThemeToWebViews(this.base);
    }
    if (
      !this.didNotifyInitialPresentationReady &&
      (!next.state.isMainWebViewLoading ||
        next.state.sharedSavePage != null ||
        next.state.mainWebViewError != null ||
        next.state.authWebViewState != null ||
        next.state.childWebViewState != null)
    ) {
      this.didNotifyInitialPresentationReady = true;
      next.inputs.onInitialPresentationReady?.();
    }
  }

  cleanupTransientRequests = () => {
    clearMainWebViewReadyFallbackTimeout(this.ctx);
    for (const timeoutId of Object.values(
      this.ctx.save.saveUrlRequestTimeouts,
    )) {
      clearTimeout(timeoutId);
    }
    this.ctx.save.saveUrlRequestTimeouts = {};
    if (this.ctx.save.saveUrlSentPillTimeout) {
      clearTimeout(this.ctx.save.saveUrlSentPillTimeout);
      this.ctx.save.saveUrlSentPillTimeout = null;
    }
    if (this.ctx.save.nativeShareSaveReturnTimeout) {
      clearTimeout(this.ctx.save.nativeShareSaveReturnTimeout);
      this.ctx.save.nativeShareSaveReturnTimeout = null;
    }
    for (const request of Object.values(this.featurebaseJwtRequests)) {
      clearTimeout(request.timeoutId);
      request.resolve(undefined);
    }
    this.featurebaseJwtRequests = {};
  };
  private ensureInitialShareDashboardReturnState = () => {
    const initialSaveUrl = initialNativeShareSaveUrl(this.ctx);
    if (
      !initialSaveUrl ||
      initialNativeShareShouldSkipPageTools(this.ctx) ||
      this.ctx.main.dashboardReturnState
    ) {
      return;
    }
    this.ctx.main.dashboardReturnState = createMobileDashboardReturnState({
      dashboardUrl: getMobileDashboardUrl(this.base),
      openedUrl: initialSaveUrl,
      returnToDashboard: true,
    });
  };
  private nativeShareIntentHandledForWebViewUrl: string | null | undefined =
    undefined;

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
      this.runNativeShareIntentHandling();
    }
    if (
      previous.nativeBottomSafeAreaInset !== inputs.nativeBottomSafeAreaInset
    ) {
      syncNativeSafeAreaInsetToWebViews(this.base);
    }
    this.scheduleStateReactions();
  }

  /** Runs the share intent handling when the main web view URL changed since its last run. */
  private handleCurrentWebViewUrlChange = (): void => {
    if (
      this.nativeShareIntentHandledForWebViewUrl ===
      this.state.currentWebViewUrl
    ) {
      return;
    }
    this.runNativeShareIntentHandling();
  };

  private runNativeShareIntentHandling(): void {
    this.nativeShareIntentHandledForWebViewUrl = this.state.currentWebViewUrl;
    this.handleNativeShareIntentChange();
  }

  handleNativeShareIntentChange = (): (() => void) => {
    if (this.hasShareIntent) {
      this.ctx.share.hasResolvedInitialShareIntent = true;
    }
    if (!this.hasShareIntent) {
      this.lastHandledShareSignature = null;
    }
    const shareSignature = this.hasShareIntent
      ? JSON.stringify({
          webUrl: this.shareIntent.webUrl ?? null,
          text: this.shareIntent.text ?? null,
          files: (this.shareIntent.files ?? []).map((file) => ({
            path: file.path,
            mimeType: file.mimeType,
            fileName: file.fileName,
          })),
        })
      : null;
    const launch = shareLaunchState(this.ctx);
    const fileSignature = launch.hasShareIntentFiles ? shareSignature : null;
    // A repeat must not cancel the request that owns the file reads.
    if (
      fileSignature != null &&
      fileSignature === this.inFlightFileShare?.signature &&
      !this.inFlightFileShare.signal.aborted
    ) {
      return () => {};
    }
    const signal = this.shareIntentRequest.start();
    this.inFlightFileShare = null;
    const routeParamUrl = getFirstParamValue(this.searchParams.dataUrl);
    const isRouteParamShareKey =
      routeParamUrl === this.services.nativeRuntime.shareExtensionKey ||
      routeParamUrl === "memexShareKey";
    const routeParamHttpUrl =
      routeParamUrl && !isRouteParamShareKey
        ? extractFirstHttpUrl(routeParamUrl)
        : undefined;
    const sharedIntentUrl = this.hasShareIntent
      ? getSharedHttpUrlFromShareIntent(this.shareIntent)
      : undefined;
    const shouldInspectSharedUrlForImage =
      isRouteParamShareKey &&
      sharedIntentUrl != null &&
      isSharedImageUrl(sharedIntentUrl) &&
      !launch.hasShareIntentFiles;
    const sharedPageUrl =
      !launch.hasDashboardFileShareIntent && !shouldInspectSharedUrlForImage
        ? sharedIntentUrl
        : undefined;
    if (
      isRouteParamShareKey &&
      !this.isReady &&
      !launch.hasNativeDashboardFileShareRoute
    ) {
      if (sharedPageUrl && !shouldSkipMobileSharePageTools(sharedPageUrl)) {
        startMobileContentScriptCache(this.ctx);
      }
      return () => {
        this.shareIntentRequest.cancel();
      };
    }
    if (fileSignature != null) {
      if (fileSignature === this.lastHandledShareSignature) {
        return () => {};
      }
      this.inFlightFileShare = { signature: fileSignature, signal };
    }
    if (launch.hasDashboardFileShareIntent) {
      this.openDashboardForForwardedShareFiles();
    }
    if (sharedPageUrl) {
      if (this.lastHandledShareSignature !== shareSignature) {
        this.lastHandledShareSignature = shareSignature;
        this.openSharedUrlImmediately(sharedPageUrl);
        this.resetShareIntent();
      }
      return () => {
        this.shareIntentRequest.cancel();
      };
    }
    void (async () => {
      let sharedItems: MobileSharedPayloadItem[] = [];
      try {
        sharedItems = this.hasShareIntent
          ? await extractForwardableShareItems(
              this.shareIntent,
              this.services.nativeSharedFile,
            )
          : [];
      } finally {
        if (this.inFlightFileShare?.signal === signal) {
          this.inFlightFileShare = null;
        }
      }
      if (signal.aborted) return;
      const firstSharedUrl = sharedItems.find(
        (
          item,
        ): item is Extract<
          MobileSharedPayloadItem,
          {
            kind: "url";
          }
        > => item.kind === "url",
      );
      const sharedDashboardFileItems = sharedItems.filter(
        (item): item is Extract<MobileSharedPayloadItem, { kind: "image" }> =>
          item.kind === "image",
      );
      if (
        shouldInspectSharedUrlForImage &&
        sharedIntentUrl &&
        this.hasShareIntent
      ) {
        if (
          shareSignature &&
          this.lastHandledShareSignature === shareSignature
        ) {
          return;
        }
        this.lastHandledShareSignature = shareSignature;
        if (signal.aborted) {
          return;
        }
        this.openDashboardForForwardedShareFiles();
        const placeholderId = `pending-mobile-image-fetch:${Date.now()}:${Math.random().toString(36).slice(2)}`;
        const share = {
          id: placeholderId,
          apiUrl: getNativeApiUrl(this.base),
          accountGeneration: this.ctx.share.shareAccountGeneration,
          cancelled: false,
        };
        forwardSharedItems(
          this.ctx,
          [{ kind: "image-placeholder", id: placeholderId }],
          share,
        );
        this.resetShareIntent();
        void completeSharedImageUrl(this.ctx, sharedIntentUrl, share);
        return;
      }
      if (
        (hasDashboardFileShareIntent(this.ctx) ||
          sharedDashboardFileItems.length > 0) &&
        this.hasShareIntent
      ) {
        if (
          shareSignature &&
          this.lastHandledShareSignature === shareSignature
        ) {
          return;
        }
        this.lastHandledShareSignature = shareSignature;
        if (signal.aborted) {
          return;
        }
        if (!isMainWebViewOnDashboard(this.ctx)) {
          openDashboardInMainWebView(this.ctx);
        }
        if (sharedDashboardFileItems.length > 0) {
          forwardSharedItems(this.ctx, sharedDashboardFileItems);
          this.resetShareIntent();
        }
        return;
      }
      if (firstSharedUrl && this.hasShareIntent) {
        if (
          shareSignature &&
          this.lastHandledShareSignature === shareSignature
        ) {
          return;
        }
        this.lastHandledShareSignature = shareSignature;
        if (signal.aborted) {
          return;
        }
        this.openSharedUrlImmediately(firstSharedUrl.value);
        this.resetShareIntent();
        return;
      }
      if (sharedItems.length > 0 && this.hasShareIntent) {
        if (
          shareSignature &&
          this.lastHandledShareSignature === shareSignature
        ) {
          return;
        }
        this.lastHandledShareSignature = shareSignature;
        if (signal.aborted) {
          return;
        }
        if (!this.state.currentWebViewUrl) {
          openDashboardInMainWebView(this.ctx);
        }
        forwardSharedItems(this.ctx, sharedItems);
        this.resetShareIntent();
        return;
      }
      if (this.hasShareIntent && isRouteParamShareKey) {
        return;
      }
      if (!routeParamHttpUrl) {
        if (
          !this.state.currentWebViewUrl &&
          !signal.aborted &&
          getRawOAuthCallbackUrl(this.base) != null &&
          shouldLoadInitialMainWebView(this.ctx)
        ) {
          const resolvedInitialWebViewUrl =
            initialWebViewUrl(this.ctx) ?? getMobileDashboardUrl(this.base);
          openUrlInMainWebView(this.ctx, resolvedInitialWebViewUrl);
        }
        return;
      }
      if (this.lastHandledRouteParamUrl === routeParamHttpUrl) {
        return;
      }
      this.lastHandledRouteParamUrl = routeParamHttpUrl;
      this.openSharedUrlImmediately(routeParamHttpUrl);
    })();
    return () => {
      this.shareIntentRequest.cancel();
    };
  };
  showSharedFilePreparationLoader = () => {
    this.ctx.child.pendingChildWebViewOpen = null;
    this.ctx.main.dashboardReturnState = null;
    this.ctx.main.latestMainNavigationState = null;
    setPendingSharedSaveUrl(this.base, null);
    setNativeShareSavePageLoadingState(this.base, null);
    setSaveUrlRequestFailureState(this.base, null);
    setSaveUrlSentPillState(this.base, null);
    setChildWebViewState(this.base, null);
    setMainWebViewError(this.base, null);
    setIsWebViewLoaded(this.base, false);
    setCurrentWebViewUrl(this.base, null);
    setIsMainWebViewLoading(this.base, true);
  };
  openDashboardForForwardedShareFiles = () => {
    this.ctx.child.pendingChildWebViewOpen = null;
    this.ctx.main.dashboardReturnState = null;
    setPendingSharedSaveUrl(this.base, null);
    setNativeShareSavePageLoadingState(this.base, null);
    setSaveUrlRequestFailureState(this.base, null);
    setSaveUrlSentPillState(this.base, null);
    setChildWebViewState(this.base, null);
    setMainWebViewError(this.base, null);
    if (isMainWebViewOnDashboard(this.ctx)) {
      return;
    }
    this.ctx.main.latestMainNavigationState = null;
    openDashboardInMainWebView(this.ctx);
  };
  openSharedUrlImmediately = (url: string) => {
    this.setState({
      sharedSavePage:
        this.state.sharedSavePage?.url === url
          ? this.state.sharedSavePage
          : { id: createMobileSaveUrlRequestId(), url },
      pendingSharedSaveUrl: url,
    });
    startPendingSharedSaveRequest(this.ctx);
    this.ctx.save.nativeShareSaveCompletedForCurrentChild = false;
    this.ctx.child.pendingChildWebViewOpen = null;
    if (shouldSkipMobileSharePageTools(url)) {
      this.ctx.main.dashboardReturnState = null;
      resetChildContentScriptInjectionState(this.ctx);
      setNativeShareSavePageLoadingState(this.base, "saving");
      setChildRuntimeErrorMessage(this.base, null);
      setSaveUrlRequestFailureState(this.base, null);
      setSaveUrlSentPillState(this.base, null);
      setChildWebViewState(this.base, null);
      setMainWebViewError(this.base, null);
      if (!isMainWebViewOnDashboard(this.ctx)) {
        this.ctx.main.latestMainNavigationState = null;
        openDashboardInMainWebView(this.ctx);
      }
      return;
    }
    this.ctx.main.dashboardReturnState = createMobileDashboardReturnState({
      dashboardUrl: getMobileDashboardUrl(this.base),
      openedUrl: url,
      returnToDashboard: true,
    });
    setNativeShareSavePageLoadingState(this.base, "saving");
    setSaveUrlRequestFailureState(this.base, null);
    setSaveUrlSentPillState(this.base, null);
    this.ctx.child.childMainFrameUrl = null;
    this.ctx.child.childMainFrameTitle = null;
    this.setState({
      childWebViewState: createInitialSharedUrlChildWebViewState(url),
      childDocumentReadyState: null,
      shouldMountChildWebView: false,
    });
    prepareChildRuntimeForUrl(this.ctx, url);
    setMainWebViewError(this.base, null);
  };
  connectSaveQueue = () => {
    const queue = this.background.linkSaveQueue;
    queue.configureAuth({
      getSession: () => this.globalLogic.plugins.auth.state.currentAuthSession,
      acceptRefresh: (previous, refreshed) => {
        if (this.globalLogic.plugins.auth.state.currentAuthSession !== previous)
          return false;
        this.globalLogic.plugins.auth.setNativeAuthSession(refreshed);
        return true;
      },
    });
    const sync = () => this.setState({ linkSaveQueue: queue.getSnapshot() });
    sync();
    const unsubscribe = queue.subscribe((event) => {
      sync();
      if (
        event.type === "sent" &&
        this.state.sharedSavePage?.requestId === event.id
      ) {
        this.setState({
          sharedSavePage: {
            ...this.state.sharedSavePage,
            processingRequestId: event.processingRequestId,
          },
        });
        finishNativeShareSaveRequest(this.ctx, { requestId: event.id });
      } else if (event.type === "sent") {
        delete this.ctx.save.saveUrlRequests[event.id];
      }
      if (event.type === "sent") {
        this.ctx.main.pendingDashboardRefreshAfterLinkSave = true;
        refreshDashboardAfterLinkSave(this.ctx);
      }
    });
    return () => {
      unsubscribe();
      queue.configureAuth(null);
    };
  };
  retryQueuedSave = async (id: string) => {
    await this.background.linkSaveQueue.retry(id);
  };
  retryFailedSaveUrlRequest = () => {
    if (!this.state.saveUrlRequestFailureState) {
      return;
    }
    void startNativeShareSaveRequest(
      this.ctx,
      this.state.saveUrlRequestFailureState.url,
    );
  };
  openSaveUrlTopUp = async () => {
    if (!this.state.saveUrlRequestFailureState) {
      return;
    }
    const requestId = createMobileSaveUrlTopUpRequestId();
    const userId = this.globalLogic.plugins.auth.state.currentUserId;
    const url = this.state.saveUrlRequestFailureState.url;
    const signal = this.signal;
    return this.executeTask("openSaveUrlTopUp", async () => {
      try {
        if (userId) {
          await this.services.revenuecat.syncUser(userId);
        }
        if (signal.aborted) return;
        const result = await this.services.revenuecat.presentUpgradeOffer({
          requestId,
          source: MOBILE_SAVE_URL_TOP_UP_SOURCE,
        });
        if (result.status === "purchased" || result.status === "restored") {
          await startNativeShareSaveRequest(this.ctx, url);
        } else if (result.status === "error") {
          throw new Error(
            result.error ?? "RevenueCat offer could not be opened",
          );
        }
      } catch (error) {
        this.services.errorHandling.captureError(error, {
          context:
            "Failed to open RevenueCat offer from mobile save URL credit blocker",
          errorClass: "yellow",
        });
        throw error;
      }
    });
  };
  openSaveUrlFailureSupport = () =>
    this.executeTask("openSaveUrlSupport", async () => {
      const signal = this.signal;
      try {
        const jwtToken = await requestFeaturebaseJwtToken(this.ctx);
        if (signal.aborted) return;
        await this.services.nativeLinking.openUrl(
          buildFeaturebaseHelpUrl({
            jwtToken,
            theme: this.globalState.colorTheme,
          }),
        );
      } catch (error) {
        if (signal.aborted) return;
        this.services.errorHandling.captureError(error, {
          context: "Failed to open mobile save URL support link",
          errorClass: "yellow",
        });
        throw error;
      }
    });
  handleSaveFeedbackTopUpCredits = () => {
    void this.openSaveUrlTopUp();
  };
  handleSaveFeedbackOpenSupport = () => {
    void this.openSaveUrlFailureSupport();
  };
  closeImageFullscreen = () => {
    setImageFullscreenState(this.base, null);
  };
  /**
   * Messages from the sidebar view: the page relay, its panel, and the
   * trusted requests the in-page sidebar used to send. Taken only from the
   * sidebar page on the instance origin.
   */
  handleSidebarWebViewMessage = (event: WebViewMessageEvent) => {
    const data = event.nativeEvent.data;
    if (
      !this.state.childWebViewState ||
      data.length > MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH ||
      !isTrustedSidebarViewMessage(this.ctx, event)
    ) {
      return;
    }
    const message = parseMobileWebViewBridgeMessage(data);
    if (!message) {
      return;
    }
    switch (message.type) {
      case MOBILE_SIDEBAR_READY_MESSAGE_TYPE:
        handleSidebarViewReady(this.ctx);
        return;
      case MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE:
        applySidebarPanelRequest(this.ctx, message);
        return;
      case MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE:
        if (isMobileShellColorThemeChangedEvent(message.event)) {
          this.globalLogic.setColorThemeFromWebRuntime(
            message.event.args[0].colorTheme,
            message.event.args[0].colorThemePreference,
          );
          return;
        }
        relaySidebarMessageToChild(this.ctx, message);
        return;
      case MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE:
      case MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE:
        relaySidebarMessageToChild(this.ctx, message);
        return;
      case MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE:
        void this.globalLogic.plugins.auth.setWebAuthState({
          hasAuthSession: message.hasAuthSession,
          userId: message.userId ?? null,
          remainingUsageBalanceMicros:
            message.remainingUsageBalanceMicros ?? null,
        });
        return;
      case MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE:
        handleTrustedAuthSessionSync(this.ctx, message);
        return;
      case MOBILE_AUTH_REQUIRED_MESSAGE_TYPE:
        requestAuthFromWebViewSurface(this.ctx, message.reason, "sidebar");
        return;
      case MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE:
        openUrlFromSidebarView(this.ctx, message);
        return;
      case MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE:
        openExternalHttpUrl(this.ctx, message.url);
        return;
      case MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE:
        runSidebarSaveUrlRequest(this.ctx, message);
        return;
      case MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE:
        void runNativeUpgrade(
          this.ctx,
          { requestId: message.requestId, source: message.source },
          "sidebar",
        );
        return;
      case MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE:
        void runNativeRestorePurchase(
          this.ctx,
          { requestId: message.requestId, source: message.source },
          "sidebar",
        );
        return;
      case MOBILE_SHARE_REQUEST_MESSAGE_TYPE:
        void runNativeShare(
          this.ctx,
          {
            requestId: message.requestId,
            source: message.source,
            title: message.title,
            text: message.text,
            url: message.url,
          },
          "sidebar",
        );
        return;
      case MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE:
        handleImageFullscreenRequest(this.ctx, message);
        return;
      case MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE:
        this.services.nativeInteraction.vibrate(message.pattern);
        return;
      case MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE:
        this.ctx.sidebar.sidebarViewHasOpenOverlay = message.hasOpenOverlay;
        return;
      case MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE:
        if (message.command === "back") {
          handleChildBackNavigationRequest(this.ctx);
        } else {
          this.childWebViewRef.current?.goForward();
        }
        return;
      case MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE:
        if (message.reason === "user-preference") {
          updateMobileActionSidebarVisibility(this.ctx, message.isVisible);
        }
        return;
      case MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE:
        reportWebViewRuntimeError(this.ctx, message, "sidebar");
        return;
      case MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE:
        this.services.errorHandling.captureError(new Error(message.error), {
          context: "sidebar-view:boot",
          errorClass: "yellow",
        });
        return;
      case MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE:
        console.warn("[mobile-hotkey-diagnostic]", message);
        return;
    }
  };
  /** A new sidebar document: it is not ready until it says so. */
  handleSidebarWebViewLoadStart = (event: WebViewNavigationEvent) => {
    resetSidebarView(this.ctx);
    this.ctx.sidebar.sidebarViewNavigationUrl = event.nativeEvent.url;
  };
  handleSidebarNavigationStateChange = (navigationState: WebViewNavigation) => {
    this.ctx.sidebar.sidebarViewNavigationUrl = navigationState.url;
  };
  /**
   * The sidebar view stays on its own page. Other web links open in the
   * website view; every other scheme is blocked.
   */
  handleSidebarShouldStartLoad = (request: ShouldStartLoadRequest) => {
    if (isAuthSessionNavigation(this.ctx, request.url)) {
      return false;
    }
    if (!isTopFrameNavigation(request)) {
      return isHttpUrl(request.url) || isInternalWebViewUrl(request.url);
    }
    if (isMobileSidebarPageUrl(request.url, getMobileDashboardUrl(this.base))) {
      return true;
    }
    if (shouldOpenUrlInMobileWebViewBrowser(request.url)) {
      openUrlFromSidebarView(this.ctx, { url: request.url });
    }
    return false;
  };
  /** No new windows: a web link opens in the website view. */
  handleSidebarOpenWindow = (event: WebViewOpenWindowEvent) => {
    const targetUrl = event.nativeEvent.targetUrl;
    if (targetUrl && shouldOpenUrlInMobileWebViewBrowser(targetUrl)) {
      openUrlFromSidebarView(this.ctx, { url: targetUrl });
    }
  };
  handleSidebarWebViewRenderProcessGone = (
    event: WebViewRenderProcessGoneEvent,
  ) => {
    captureMobileWebViewError(
      this.ctx,
      `sidebar-view:render-process-gone:${event.nativeEvent.didCrash ? "crash" : "killed"}`,
      new Error("Sidebar WebView render process gone"),
    );
    resetSidebarView(this.ctx);
    this.setState({
      sidebarViewReloadKey: this.state.sidebarViewReloadKey + 1,
    });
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
