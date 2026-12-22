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
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  type MobileBrowserNavigationStateMessage,
  type MobileImageFullscreenRequestMessage,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { type SupportedMobileOAuthProvider } from "./mobile-webview-bridge";
import {
  MOBILE_SAVE_URL_SENT_PILL_MS,
  SaveUrlRequestState,
} from "../utils/save-url-request-values";
import { MobileBrowserWebViewSurface } from "../utils/web-view-state-types";
import { MobileSharedPayloadItem } from "../utils/mobile-share-payload";
import type {
  WelcomeScreenState,
  WelcomeScreenOperationBase,
  ForwardedImageShare,
} from "./welcome-screen-state";
import { setImageFullscreenState } from "./welcome-screen-state-updates";
import { syncShellThemeToWebViews } from "./web-view-surface-scripts";
import { switchToDefaultInstance } from "./native-bridge-requests";
import type {
  WelcomeScreenDeps,
  WelcomeScreenSessions,
} from "./welcome-screen-sessions";
import {
  markSaveUrlRequestSent,
  returnToDashboardFromSaveFailure,
  returnToDashboardFromSaveOverlay,
  resumeSaveQueue,
  scheduleSaveUrlSentPillDismiss,
  showSaveUrlSentPill,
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
  openDashboardForForwardedShareFiles,
  openSharedUrlImmediately,
  showSharedFilePreparationLoader,
} from "./native-share-intent";
import { retryQueuedSave } from "./link-save-queue-connection";
import {
  createSaveUrlTopUpTask,
  retryFailedSaveUrlRequest,
  runSaveUrlSupportTask,
} from "./save-url-failure-actions";
import { handleWebViewMessage } from "./main-web-view-messages";
import { handleMobileBackNavigationRequest } from "./back-navigation";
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
} from "./child-web-view-navigation";
import { handleShouldStartLoad } from "./web-view-load-requests";
import {
  handleAuthShouldStartLoad,
  handleAuthWebViewMessage,
  handleAuthWebViewNavigationStateChange,
  handleAuthWebViewOpenWindow,
} from "./auth-web-view-events";
import {
  handleIncomingOAuthCallbackUrl,
  handleOAuthOverlayCallback,
  handleOAuthOverlayShouldStartLoad,
  handlePendingExternalOAuthCallback,
} from "./native-oauth-callbacks";
import { runNativeOAuthFallback } from "./native-oauth-sign-in";
import {
  closeOAuthOverlay,
  handleOAuthOverlayClose,
  handleOAuthOverlayError,
} from "./native-oauth-results";
import { saveSharedImageUrlForDashboard } from "./image-share";
import { forwardSharedItems } from "./forwarded-share-payload";
import {
  canAnnotateSharedPage,
  finishNativeShareSaveRequest,
  getSavedPageContext,
  handleSavePageReturnToSourceApp,
  openSavedPageReader,
  scheduleNativeShareSaveReturn,
  startNativeShareSaveRequest,
} from "./native-share-save";
import {
  closeAuthWebView,
  completeAuthWebViewSignIn,
  hasRecentlyAcceptedAuthSession,
  openAuthWebView,
  shouldIgnoreStaleEmptyAuthSessionSync,
  shouldKeepNativeSessionDuringAuthSettle,
  shouldSuppressAuthPromptForNativeSession,
} from "./auth-prompt";
import { updateMobileActionSidebarVisibility } from "./action-sidebar-visibility";
import {
  closeChildWebView,
  handleChildBackNavigationRequest,
  openFailedPageInBrowser,
  openUrlInChildWebView,
} from "./child-web-view-page";
import {
  ensureDashboardInMainWebView,
  handleImageFullscreenRequest,
  openDashboardInMainWebView,
  openUrlInMainWebView,
} from "./main-web-view-navigation";
import {
  prepareChildRuntimeForUrl,
  refreshMobileContentScriptForChildUrl,
} from "./child-content-script-source";
import {
  buildChildNavigationStateForContentScript,
  injectMobileContentScriptIntoChildWebView,
} from "./child-content-script-injection";
// A test imports this type from here.
/** The task runner of the Logic, for the operations that record their progress in state. */
export type WelcomeScreenTaskRunner = (
  name: "openSaveUrlTopUp" | "openSaveUrlSupport" | "returnToDefaultInstance",
  task: () => Promise<void>,
) => Promise<void>;

/** Everything the operations of the welcome screen may read and write. */
export type WelcomeScreenContext = WelcomeScreenDeps<
  keyof WelcomeScreenOperationBase,
  keyof WelcomeScreenSessions
>;

/**
 * The operations that the view model and callers outside the Logic use.
 * Made once for each Logic, so every entry keeps its identity. Each entry
 * gives the context of the Logic to one operation function.
 */
export const createWelcomeScreenOperations = ({
  ctx,
  runTask,
}: {
  ctx: WelcomeScreenContext;
  runTask: WelcomeScreenTaskRunner;
}) => {
  const openSaveUrlTopUp = async () => {
    const task = createSaveUrlTopUpTask(ctx);
    if (!task) {
      return;
    }
    return runTask("openSaveUrlTopUp", task);
  };
  const openSaveUrlFailureSupport = () =>
    runTask("openSaveUrlSupport", () => runSaveUrlSupportTask(ctx));
  return Object.freeze({
    handleSidebarWebViewMessage: (event: WebViewMessageEvent) =>
      handleSidebarWebViewMessage(ctx, event),
    handleSidebarWebViewLoadStart: (event: WebViewNavigationEvent) =>
      handleSidebarWebViewLoadStart(ctx, event),
    handleSidebarNavigationStateChange: (navigationState: WebViewNavigation) =>
      handleSidebarNavigationStateChange(ctx, navigationState),
    handleSidebarShouldStartLoad: (request: ShouldStartLoadRequest) =>
      handleSidebarShouldStartLoad(ctx, request),
    handleSidebarOpenWindow: (event: WebViewOpenWindowEvent) =>
      handleSidebarOpenWindow(ctx, event),
    handleSidebarWebViewRenderProcessGone: (
      event: WebViewRenderProcessGoneEvent,
    ) => handleSidebarWebViewRenderProcessGone(ctx, event),
    showSharedFilePreparationLoader: () => showSharedFilePreparationLoader(ctx),
    openDashboardForForwardedShareFiles: () =>
      openDashboardForForwardedShareFiles(ctx),
    openSharedUrlImmediately: (url: string) =>
      openSharedUrlImmediately(ctx, url),
    retryQueuedSave: (id: string) => retryQueuedSave(ctx, id),
    resumeSaveQueue: () => resumeSaveQueue(ctx),
    retryFailedSaveUrlRequest: () => retryFailedSaveUrlRequest(ctx),
    handleWebViewMessage: (event: WebViewMessageEvent) =>
      handleWebViewMessage(ctx, event),
    handleMobileBackNavigationRequest: (
      options: { consumeUnhandled?: boolean } = {},
    ) => handleMobileBackNavigationRequest(ctx, options),
    handleWebViewLoadEnd: (event: WebViewNavigationEvent | WebViewErrorEvent) =>
      handleWebViewLoadEnd(ctx, event),
    handleNavigationStateChange: (navigationState: WebViewNavigation) =>
      handleNavigationStateChange(ctx, navigationState),
    handleOpenWindow: (event: WebViewOpenWindowEvent) =>
      handleOpenWindow(ctx, event),
    handleMainWebViewError: (event: WebViewErrorEvent) =>
      handleMainWebViewError(ctx, event),
    handleMainWebViewHttpError: (event: WebViewHttpErrorEvent) =>
      handleMainWebViewHttpError(ctx, event),
    handleMainWebViewRenderProcessGone: (
      event: WebViewRenderProcessGoneEvent,
    ) => handleMainWebViewRenderProcessGone(ctx, event),
    handleChildWebViewMessage: (event: WebViewMessageEvent) =>
      handleChildWebViewMessage(ctx, event),
    handleChildNavigationStateChange: (navigationState: WebViewNavigation) =>
      handleChildNavigationStateChange(ctx, navigationState),
    handleChildWebViewLoadStart: (event: WebViewNavigationEvent) =>
      handleChildWebViewLoadStart(ctx, event),
    handleChildWebViewLoadEnd: (
      event: WebViewNavigationEvent | WebViewErrorEvent,
    ) => handleChildWebViewLoadEnd(ctx, event),
    handleChildWebViewError: (event: WebViewErrorEvent) =>
      handleChildWebViewError(ctx, event),
    handleChildWebViewHttpError: (event: WebViewHttpErrorEvent) =>
      handleChildWebViewHttpError(ctx, event),
    handleChildWebViewRenderProcessGone: (
      event: WebViewRenderProcessGoneEvent,
    ) => handleChildWebViewRenderProcessGone(ctx, event),
    handleChildShouldStartLoad: (request: ShouldStartLoadRequest) =>
      handleChildShouldStartLoad(ctx, request),
    handleChildOpenWindow: (event: WebViewOpenWindowEvent) =>
      handleChildOpenWindow(ctx, event),
    handleShouldStartLoad: (request: ShouldStartLoadRequest) =>
      handleShouldStartLoad(ctx, request),
    handleAuthWebViewMessage: (event: WebViewMessageEvent) =>
      handleAuthWebViewMessage(ctx, event),
    handleAuthWebViewOpenWindow: (event: WebViewOpenWindowEvent) =>
      handleAuthWebViewOpenWindow(ctx, event),
    handleAuthWebViewNavigationStateChange: (
      navigationState: WebViewNavigation,
    ) => handleAuthWebViewNavigationStateChange(ctx, navigationState),
    handleAuthShouldStartLoad: (request: ShouldStartLoadRequest) =>
      handleAuthShouldStartLoad(ctx, request),
    handleOAuthOverlayCallback: (callbackUrl: string) =>
      handleOAuthOverlayCallback(ctx, callbackUrl),
    handlePendingExternalOAuthCallback: (callbackUrl: string) =>
      handlePendingExternalOAuthCallback(ctx, callbackUrl),
    handleIncomingOAuthCallbackUrl: (callbackUrl: string) =>
      handleIncomingOAuthCallbackUrl(ctx, callbackUrl),
    handleOAuthOverlayShouldStartLoad: (request: ShouldStartLoadRequest) =>
      handleOAuthOverlayShouldStartLoad(ctx, request),
    runNativeOAuthFallback: (params: {
      authorizeUrl: string;
      provider: SupportedMobileOAuthProvider;
    }) => runNativeOAuthFallback(ctx, params),
    closeOAuthOverlay: (error?: string) => closeOAuthOverlay(ctx, error),
    handleOAuthOverlayClose: () => handleOAuthOverlayClose(ctx),
    handleOAuthOverlayError: (description: string) =>
      handleOAuthOverlayError(ctx, description),
    saveSharedImageUrlForDashboard: (
      url: string,
      placeholderId: string,
      share?: ForwardedImageShare,
    ) => saveSharedImageUrlForDashboard(ctx, url, placeholderId, share),
    forwardSharedItems: (
      sharedItems: MobileSharedPayloadItem[],
      imageShare: ForwardedImageShare | null = null,
    ) => forwardSharedItems(ctx, sharedItems, imageShare),
    scheduleNativeShareSaveReturn: () => scheduleNativeShareSaveReturn(ctx),
    finishNativeShareSaveRequest: (params: {
      requestId: string;
      errorMessage?: string;
      errorCode?: string;
      lifecycle?: { request: SaveUrlRequestState; signal: AbortSignal };
    }) => finishNativeShareSaveRequest(ctx, params),
    startNativeShareSaveRequest: (url: string) =>
      startNativeShareSaveRequest(ctx, url),
    getSavedPageContext: () => getSavedPageContext(ctx),
    openSavedPageReader: () => openSavedPageReader(ctx),
    canAnnotateSharedPage: (state: Readonly<WelcomeScreenState>) => {
      return canAnnotateSharedPage(ctx, state);
    },
    handleSavePageReturnToSourceApp: () => handleSavePageReturnToSourceApp(ctx),
    completeAuthWebViewSignIn: (session: AuthSessionPayload) =>
      completeAuthWebViewSignIn(ctx, session),
    hasRecentlyAcceptedAuthSession: () => hasRecentlyAcceptedAuthSession(ctx),
    shouldKeepNativeSessionDuringAuthSettle: () =>
      shouldKeepNativeSessionDuringAuthSettle(ctx),
    shouldSuppressAuthPromptForNativeSession: (reason?: string) =>
      shouldSuppressAuthPromptForNativeSession(ctx, reason),
    shouldIgnoreStaleEmptyAuthSessionSync: (reason?: string) =>
      shouldIgnoreStaleEmptyAuthSessionSync(ctx, reason),
    openAuthWebView: (
      reason?: string,
      openerSurface: MobileBrowserWebViewSurface = "main",
    ) => openAuthWebView(ctx, reason, openerSurface),
    closeAuthWebView: () => closeAuthWebView(ctx),
    scheduleSaveUrlSentPillDismiss: (
      id: string,
      delayMs = MOBILE_SAVE_URL_SENT_PILL_MS,
    ) => scheduleSaveUrlSentPillDismiss(ctx, id, delayMs),
    showSaveUrlSentPill: (url: string) => showSaveUrlSentPill(ctx, url),
    markSaveUrlRequestSent: (requestId: string) =>
      markSaveUrlRequestSent(ctx, requestId),
    returnToDashboardFromSaveFailure: () =>
      returnToDashboardFromSaveFailure(ctx),
    returnToDashboardFromSaveOverlay: () =>
      returnToDashboardFromSaveOverlay(ctx),
    updateMobileActionSidebarVisibility: (isVisible: boolean) =>
      updateMobileActionSidebarVisibility(ctx, isVisible),
    openUrlInChildWebView: (
      url: string,
      options: {
        savedUrl?: string;
        selectorId?: string;
      } = {},
    ) => openUrlInChildWebView(ctx, url, options),
    closeChildWebView: () => closeChildWebView(ctx),
    handleChildBackNavigationRequest: () =>
      handleChildBackNavigationRequest(ctx),
    openFailedPageInBrowser: () => openFailedPageInBrowser(ctx),
    openUrlInMainWebView: (
      requestedUrl: string,
      options: {
        returnToDashboard?: boolean;
      } = {},
    ) => openUrlInMainWebView(ctx, requestedUrl, options),
    openDashboardInMainWebView: () => openDashboardInMainWebView(ctx),
    ensureDashboardInMainWebView: () => ensureDashboardInMainWebView(ctx),
    handleImageFullscreenRequest: (
      message: MobileImageFullscreenRequestMessage,
    ) => handleImageFullscreenRequest(ctx, message),
    refreshMobileContentScriptForChildUrl: (url: string) =>
      refreshMobileContentScriptForChildUrl(ctx, url),
    prepareChildRuntimeForUrl: (url: string) =>
      prepareChildRuntimeForUrl(ctx, url),
    injectMobileContentScriptIntoChildWebView: (
      url: string | null | undefined,
      documentId: string,
    ) => injectMobileContentScriptIntoChildWebView(ctx, url, documentId),
    buildChildNavigationStateForContentScript: (
      message: MobileBrowserNavigationStateMessage,
    ) => buildChildNavigationStateForContentScript(ctx, message),
    syncShellThemeToWebViews: () => syncShellThemeToWebViews(ctx.base),
    /** Return to the default deployment from the main web view failure screen. */
    returnToDefaultInstance: () =>
      runTask("returnToDefaultInstance", () => switchToDefaultInstance(ctx)),
    handleSaveFeedbackTopUpCredits: () => {
      void openSaveUrlTopUp();
    },
    handleSaveFeedbackOpenSupport: () => {
      void openSaveUrlFailureSupport();
    },
    closeImageFullscreen: () => {
      setImageFullscreenState(ctx.base, null);
    },
  });
};

export type WelcomeScreenOperations = ReturnType<
  typeof createWelcomeScreenOperations
>;
