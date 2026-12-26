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
import { setImageFullscreenState } from "./welcome-screen-state-updates";
import { switchToDefaultInstance } from "./native-bridge-requests";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  returnToDashboardFromSaveFailure,
  returnToDashboardFromSaveOverlay,
  resumeSaveQueue,
} from "./save-url-requests";
import {
  handleSidebarNavigationStateChange,
  handleSidebarOpenWindow,
  handleSidebarShouldStartLoad,
  handleSidebarWebViewLoadStart,
  handleSidebarWebViewMessage,
  handleSidebarWebViewRenderProcessGone,
} from "./sidebar-web-view-events";
import { retryQueuedSave } from "./link-save-queue-connection";
import {
  createSaveUrlTopUpTask,
  retryFailedSaveUrlRequest,
  runSaveUrlSupportTask,
} from "./save-url-failure-actions";
import { handleWebViewMessage } from "./main-web-view-messages";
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
import { handleOAuthOverlayShouldStartLoad } from "./native-oauth-callbacks";
import {
  handleOAuthOverlayClose,
  handleOAuthOverlayError,
} from "./native-oauth-results";
import {
  canAnnotateSharedPage,
  getFailedSharedSave,
  getSavedPageContext,
  isSharedSaveWaitingForSignIn,
  openSavedPageReader,
} from "./native-share-save";
import { closeAuthWebView, promptSaveSignIn } from "./auth-prompt";
import { openFailedPageInBrowser } from "./child-web-view-page";
import { ensureDashboardInMainWebView } from "./main-web-view-navigation";

/** The task runner of the Logic, for the operations that record their progress in state. */
export type WelcomeScreenTaskRunner = (
  name: "openSaveUrlTopUp" | "openSaveUrlSupport" | "returnToDefaultInstance",
  task: () => Promise<void>,
) => Promise<void>;

/**
 * The operations that the view model and the saved page screen use.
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
    retryQueuedSave: (id: string) => retryQueuedSave(ctx, id),
    resumeSaveQueue: () => resumeSaveQueue(ctx),
    retryFailedSaveUrlRequest: () => retryFailedSaveUrlRequest(ctx),
    handleWebViewMessage: (event: WebViewMessageEvent) =>
      handleWebViewMessage(ctx, event),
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
    handleOAuthOverlayShouldStartLoad: (request: ShouldStartLoadRequest) =>
      handleOAuthOverlayShouldStartLoad(ctx, request),
    handleOAuthOverlayClose: () => handleOAuthOverlayClose(ctx),
    handleOAuthOverlayError: (description: string) =>
      handleOAuthOverlayError(ctx, description),
    getSavedPageContext: () => getSavedPageContext(ctx),
    openSavedPageReader: () => openSavedPageReader(ctx),
    canAnnotateSharedPage,
    getFailedSharedSave,
    isSharedSaveWaitingForSignIn,
    promptSaveSignIn: () => promptSaveSignIn(ctx),
    closeAuthWebView: () => closeAuthWebView(ctx),
    returnToDashboardFromSaveFailure: () =>
      returnToDashboardFromSaveFailure(ctx),
    returnToDashboardFromSaveOverlay: () =>
      returnToDashboardFromSaveOverlay(ctx),
    openFailedPageInBrowser: () => openFailedPageInBrowser(ctx),
    ensureDashboardInMainWebView: () => ensureDashboardInMainWebView(ctx),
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
      setImageFullscreenState(ctx, null);
    },
  });
};

export type WelcomeScreenOperations = ReturnType<
  typeof createWelcomeScreenOperations
>;
