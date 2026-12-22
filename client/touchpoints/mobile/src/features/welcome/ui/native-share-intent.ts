import {
  extractFirstHttpUrl,
  getSharedHttpUrlFromShareIntent,
  isSharedImageUrl,
} from "./mobile-share-intent";
import { createMobileDashboardReturnState } from "./mobile-navigation-stack";
import {
  createInitialSharedUrlChildWebViewState,
  shouldSkipMobileSharePageTools,
} from "./mobile-save-url-state";
import { createMobileSaveUrlRequestId } from "../utils/save-url-request-values";
import { getFirstParamValue } from "../utils/web-view-urls";
import { MobileSharedPayloadItem } from "../utils/mobile-share-payload";
import { extractForwardableShareItems } from "./shared-file";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import {
  getMobileDashboardUrl,
  getNativeApiUrl,
  getRawOAuthCallbackUrl,
} from "./native-session-values";
import {
  setChildRuntimeErrorMessage,
  setChildWebViewState,
  setCurrentWebViewUrl,
  setIsMainWebViewLoading,
  setIsWebViewLoaded,
  setMainWebViewError,
  setNativeShareSavePageLoadingState,
  setPendingSharedSaveUrl,
  setSaveUrlRequestFailureState,
  setSaveUrlSentPillState,
} from "./welcome-screen-state-updates";
import { resetChildContentScriptInjectionState } from "./child-content-script-injection";
import {
  prepareChildRuntimeForUrl,
  startMobileContentScriptCache,
} from "./child-content-script-source";
import {
  isMainWebViewOnDashboard,
  openDashboardInMainWebView,
  openUrlInMainWebView,
} from "./main-web-view-navigation";
import {
  hasDashboardFileShareIntent,
  initialNativeShareSaveUrl,
  initialNativeShareShouldSkipPageTools,
  initialWebViewUrl,
  shareLaunchState,
  shouldLoadInitialMainWebView,
} from "./share-launch-values";
import { startPendingSharedSaveRequest } from "./native-share-save";
import { forwardSharedItems } from "./forwarded-share-payload";
import { completeSharedImageUrl } from "./image-share";

/** Native share intents: their startup, their dashboard return and the shared URL or files. */
export type NativeShareIntentDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  "auth" | "child" | "main" | "runtime" | "save" | "share"
>;

export const ensureInitialShareDashboardReturnState = (
  deps: NativeShareIntentDeps,
) => {
  const initialSaveUrl = initialNativeShareSaveUrl(deps);
  if (
    !initialSaveUrl ||
    initialNativeShareShouldSkipPageTools(deps) ||
    deps.main.dashboardReturnState
  ) {
    return;
  }
  deps.main.dashboardReturnState = createMobileDashboardReturnState({
    dashboardUrl: getMobileDashboardUrl(deps.base),
    openedUrl: initialSaveUrl,
    returnToDashboard: true,
  });
};
/** Runs the share intent handling when the main web view URL changed since its last run. */
export const handleCurrentWebViewUrlChange = (
  deps: NativeShareIntentDeps,
): void => {
  if (
    deps.share.nativeShareIntentHandledForWebViewUrl ===
    deps.base.getState().currentWebViewUrl
  ) {
    return;
  }
  runNativeShareIntentHandling(deps);
};
export function runNativeShareIntentHandling(
  deps: NativeShareIntentDeps,
): void {
  deps.share.nativeShareIntentHandledForWebViewUrl =
    deps.base.getState().currentWebViewUrl;
  handleNativeShareIntentChange(deps);
}
export const handleNativeShareIntentChange = (
  deps: NativeShareIntentDeps,
): (() => void) => {
  if (deps.base.getInputs().hasShareIntent) {
    deps.share.hasResolvedInitialShareIntent = true;
  }
  if (!deps.base.getInputs().hasShareIntent) {
    deps.share.lastHandledShareSignature = null;
  }
  const shareSignature = deps.base.getInputs().hasShareIntent
    ? JSON.stringify({
        webUrl: deps.base.getInputs().shareIntent.webUrl ?? null,
        text: deps.base.getInputs().shareIntent.text ?? null,
        files: (deps.base.getInputs().shareIntent.files ?? []).map((file) => ({
          path: file.path,
          mimeType: file.mimeType,
          fileName: file.fileName,
        })),
      })
    : null;
  const launch = shareLaunchState(deps);
  const fileSignature = launch.hasShareIntentFiles ? shareSignature : null;
  // A repeat must not cancel the request that owns the file reads.
  if (
    fileSignature != null &&
    fileSignature === deps.share.inFlightFileShare?.signature &&
    !deps.share.inFlightFileShare.signal.aborted
  ) {
    return () => {};
  }
  const signal = deps.share.shareIntentRequest.start();
  deps.share.inFlightFileShare = null;
  const routeParamUrl = getFirstParamValue(
    deps.base.getInputs().searchParams.dataUrl,
  );
  const isRouteParamShareKey =
    routeParamUrl === deps.base.services.nativeRuntime.shareExtensionKey ||
    routeParamUrl === "memexShareKey";
  const routeParamHttpUrl =
    routeParamUrl && !isRouteParamShareKey
      ? extractFirstHttpUrl(routeParamUrl)
      : undefined;
  const sharedIntentUrl = deps.base.getInputs().hasShareIntent
    ? getSharedHttpUrlFromShareIntent(deps.base.getInputs().shareIntent)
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
    !deps.base.getInputs().isReady &&
    !launch.hasNativeDashboardFileShareRoute
  ) {
    if (sharedPageUrl && !shouldSkipMobileSharePageTools(sharedPageUrl)) {
      startMobileContentScriptCache(deps);
    }
    return () => {
      deps.share.shareIntentRequest.cancel();
    };
  }
  if (fileSignature != null) {
    if (fileSignature === deps.share.lastHandledShareSignature) {
      return () => {};
    }
    deps.share.inFlightFileShare = { signature: fileSignature, signal };
  }
  if (launch.hasDashboardFileShareIntent) {
    openDashboardForForwardedShareFiles(deps);
  }
  if (sharedPageUrl) {
    if (deps.share.lastHandledShareSignature !== shareSignature) {
      deps.share.lastHandledShareSignature = shareSignature;
      openSharedUrlImmediately(deps, sharedPageUrl);
      deps.base.getInputs().resetShareIntent();
    }
    return () => {
      deps.share.shareIntentRequest.cancel();
    };
  }
  void (async () => {
    let sharedItems: MobileSharedPayloadItem[] = [];
    try {
      sharedItems = deps.base.getInputs().hasShareIntent
        ? await extractForwardableShareItems(
            deps.base.getInputs().shareIntent,
            deps.base.services.nativeSharedFile,
          )
        : [];
    } finally {
      if (deps.share.inFlightFileShare?.signal === signal) {
        deps.share.inFlightFileShare = null;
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
      deps.base.getInputs().hasShareIntent
    ) {
      if (
        shareSignature &&
        deps.share.lastHandledShareSignature === shareSignature
      ) {
        return;
      }
      deps.share.lastHandledShareSignature = shareSignature;
      if (signal.aborted) {
        return;
      }
      openDashboardForForwardedShareFiles(deps);
      const placeholderId = `pending-mobile-image-fetch:${Date.now()}:${Math.random().toString(36).slice(2)}`;
      const share = {
        id: placeholderId,
        apiUrl: getNativeApiUrl(deps.base),
        accountGeneration: deps.share.shareAccountGeneration,
        cancelled: false,
      };
      forwardSharedItems(
        deps,
        [{ kind: "image-placeholder", id: placeholderId }],
        share,
      );
      deps.base.getInputs().resetShareIntent();
      void completeSharedImageUrl(deps, sharedIntentUrl, share);
      return;
    }
    if (
      (hasDashboardFileShareIntent(deps) ||
        sharedDashboardFileItems.length > 0) &&
      deps.base.getInputs().hasShareIntent
    ) {
      if (
        shareSignature &&
        deps.share.lastHandledShareSignature === shareSignature
      ) {
        return;
      }
      deps.share.lastHandledShareSignature = shareSignature;
      if (signal.aborted) {
        return;
      }
      if (!isMainWebViewOnDashboard(deps)) {
        openDashboardInMainWebView(deps);
      }
      if (sharedDashboardFileItems.length > 0) {
        forwardSharedItems(deps, sharedDashboardFileItems);
        deps.base.getInputs().resetShareIntent();
      }
      return;
    }
    if (firstSharedUrl && deps.base.getInputs().hasShareIntent) {
      if (
        shareSignature &&
        deps.share.lastHandledShareSignature === shareSignature
      ) {
        return;
      }
      deps.share.lastHandledShareSignature = shareSignature;
      if (signal.aborted) {
        return;
      }
      openSharedUrlImmediately(deps, firstSharedUrl.value);
      deps.base.getInputs().resetShareIntent();
      return;
    }
    if (sharedItems.length > 0 && deps.base.getInputs().hasShareIntent) {
      if (
        shareSignature &&
        deps.share.lastHandledShareSignature === shareSignature
      ) {
        return;
      }
      deps.share.lastHandledShareSignature = shareSignature;
      if (signal.aborted) {
        return;
      }
      if (!deps.base.getState().currentWebViewUrl) {
        openDashboardInMainWebView(deps);
      }
      forwardSharedItems(deps, sharedItems);
      deps.base.getInputs().resetShareIntent();
      return;
    }
    if (deps.base.getInputs().hasShareIntent && isRouteParamShareKey) {
      return;
    }
    if (!routeParamHttpUrl) {
      if (
        !deps.base.getState().currentWebViewUrl &&
        !signal.aborted &&
        getRawOAuthCallbackUrl(deps.base) != null &&
        shouldLoadInitialMainWebView(deps)
      ) {
        const resolvedInitialWebViewUrl =
          initialWebViewUrl(deps) ?? getMobileDashboardUrl(deps.base);
        openUrlInMainWebView(deps, resolvedInitialWebViewUrl);
      }
      return;
    }
    if (deps.share.lastHandledRouteParamUrl === routeParamHttpUrl) {
      return;
    }
    deps.share.lastHandledRouteParamUrl = routeParamHttpUrl;
    openSharedUrlImmediately(deps, routeParamHttpUrl);
  })();
  return () => {
    deps.share.shareIntentRequest.cancel();
  };
};
export const showSharedFilePreparationLoader = (
  deps: NativeShareIntentDeps,
) => {
  deps.child.pendingChildWebViewOpen = null;
  deps.main.dashboardReturnState = null;
  deps.main.latestMainNavigationState = null;
  setPendingSharedSaveUrl(deps.base, null);
  setNativeShareSavePageLoadingState(deps.base, null);
  setSaveUrlRequestFailureState(deps.base, null);
  setSaveUrlSentPillState(deps.base, null);
  setChildWebViewState(deps.base, null);
  setMainWebViewError(deps.base, null);
  setIsWebViewLoaded(deps.base, false);
  setCurrentWebViewUrl(deps.base, null);
  setIsMainWebViewLoading(deps.base, true);
};
export const openDashboardForForwardedShareFiles = (
  deps: NativeShareIntentDeps,
) => {
  deps.child.pendingChildWebViewOpen = null;
  deps.main.dashboardReturnState = null;
  setPendingSharedSaveUrl(deps.base, null);
  setNativeShareSavePageLoadingState(deps.base, null);
  setSaveUrlRequestFailureState(deps.base, null);
  setSaveUrlSentPillState(deps.base, null);
  setChildWebViewState(deps.base, null);
  setMainWebViewError(deps.base, null);
  if (isMainWebViewOnDashboard(deps)) {
    return;
  }
  deps.main.latestMainNavigationState = null;
  openDashboardInMainWebView(deps);
};
export const openSharedUrlImmediately = (
  deps: NativeShareIntentDeps,
  url: string,
) => {
  deps.base.setState({
    sharedSavePage:
      deps.base.getState().sharedSavePage?.url === url
        ? deps.base.getState().sharedSavePage
        : { id: createMobileSaveUrlRequestId(), url },
    pendingSharedSaveUrl: url,
  });
  startPendingSharedSaveRequest(deps);
  deps.save.nativeShareSaveCompletedForCurrentChild = false;
  deps.child.pendingChildWebViewOpen = null;
  if (shouldSkipMobileSharePageTools(url)) {
    deps.main.dashboardReturnState = null;
    resetChildContentScriptInjectionState(deps);
    setNativeShareSavePageLoadingState(deps.base, "saving");
    setChildRuntimeErrorMessage(deps.base, null);
    setSaveUrlRequestFailureState(deps.base, null);
    setSaveUrlSentPillState(deps.base, null);
    setChildWebViewState(deps.base, null);
    setMainWebViewError(deps.base, null);
    if (!isMainWebViewOnDashboard(deps)) {
      deps.main.latestMainNavigationState = null;
      openDashboardInMainWebView(deps);
    }
    return;
  }
  deps.main.dashboardReturnState = createMobileDashboardReturnState({
    dashboardUrl: getMobileDashboardUrl(deps.base),
    openedUrl: url,
    returnToDashboard: true,
  });
  setNativeShareSavePageLoadingState(deps.base, "saving");
  setSaveUrlRequestFailureState(deps.base, null);
  setSaveUrlSentPillState(deps.base, null);
  deps.child.childMainFrameUrl = null;
  deps.child.childMainFrameTitle = null;
  deps.base.setState({
    childWebViewState: createInitialSharedUrlChildWebViewState(url),
    childDocumentReadyState: null,
    shouldMountChildWebView: false,
  });
  prepareChildRuntimeForUrl(deps, url);
  setMainWebViewError(deps.base, null);
};
