import { Cause, Effect, Exit } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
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
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getMobileDashboardUrl,
  getNativeApiUrl,
  getRawOAuthCallbackUrl,
} from "./native-session-values";
import {
  setChildRuntimeErrorMessage,
  setChildWebViewState,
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
import {
  forwardSharedItems,
  getImageShareAccountId,
} from "./forwarded-share-payload";
import { completeSharedImageUrl } from "./image-share";

export const ensureInitialShareDashboardReturnState = (
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "main" | "share">,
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
    dashboardUrl: getMobileDashboardUrl(deps),
    openedUrl: initialSaveUrl,
    returnToDashboard: true,
  });
};
/** Runs the share intent handling when the main web view URL changed since its last run. */
export const handleCurrentWebViewUrlChange = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "child"
    | "main"
    | "runtime"
    | "save"
    | "share"
    | "auth"
  >,
): void => {
  if (
    deps.share.nativeShareIntentHandledForWebViewUrl ===
    deps.getState().currentWebViewUrl
  ) {
    return;
  }
  runNativeShareIntentHandling(deps);
};
export function runNativeShareIntentHandling(
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "child"
    | "main"
    | "runtime"
    | "save"
    | "share"
    | "auth"
  >,
): void {
  deps.share.nativeShareIntentHandledForWebViewUrl =
    deps.getState().currentWebViewUrl;
  handleNativeShareIntentChange(deps);
}
const readShareSignature = (deps: Pick<WelcomeScreenContext, "getInputs">) => {
  const { hasShareIntent, shareIntent } = deps.getInputs();
  return hasShareIntent
    ? JSON.stringify({
        webUrl: shareIntent.webUrl ?? null,
        text: shareIntent.text ?? null,
        files: (shareIntent.files ?? []).map((file) => ({
          path: file.path,
          mimeType: file.mimeType,
          fileName: file.fileName,
        })),
      })
    : null;
};
export function syncShareAccount(
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getInputs" | "getState" | "setState" | "share"
  >,
): void {
  const accountId = getImageShareAccountId(deps);
  const previous = deps.share.shareAccountId;
  const items = deps.getState().forwardedShareItems;
  // A closed screen can learn the account, but not store it with the photo.
  const isUnassigned = items.some(
    (item) => item.kind === "image" && !item.recipientUserId,
  );
  if (accountId === previous && !isUnassigned) return;
  deps.share.shareAccountId = accountId;
  const localPhotos =
    !deps.share.forwardedImageShare &&
    items.some((item) => item.kind === "image");
  if (previous === null || accountId === previous) {
    // A photo can finish loading before the stored session is restored.
    if (localPhotos && accountId) {
      deps.setState({
        forwardedShareItems: items.map((item) =>
          item.kind === "image"
            ? { ...item, recipientUserId: accountId }
            : item,
        ),
      });
    }
    return;
  }
  deps.share.shareAccountGeneration++;
  if (localPhotos) forwardSharedItems(deps, []);
  const signature = readShareSignature(deps);
  if (
    shareLaunchState(deps).hasShareIntentFiles &&
    signature !== deps.share.lastHandledShareSignature
  ) {
    deps.share.shareIntentRequest.cancel();
    deps.share.lastHandledShareSignature = signature;
    deps.getInputs().resetShareIntent();
  }
}
const handleNativeShareIntentChange = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "child"
    | "main"
    | "runtime"
    | "save"
    | "share"
    | "auth"
  >,
): (() => void) => {
  if (deps.getInputs().hasShareIntent) {
    deps.share.hasResolvedInitialShareIntent = true;
  }
  if (!deps.getInputs().hasShareIntent) {
    deps.share.lastHandledShareSignature = null;
  }
  const shareSignature = readShareSignature(deps);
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
    deps.getInputs().searchParams.dataUrl,
  );
  const isRouteParamShareKey =
    routeParamUrl === deps.services.nativeRuntime.shareExtensionKey ||
    routeParamUrl === "memexShareKey";
  const routeParamHttpUrl =
    routeParamUrl && !isRouteParamShareKey
      ? extractFirstHttpUrl(routeParamUrl)
      : undefined;
  const sharedIntentUrl = deps.getInputs().hasShareIntent
    ? getSharedHttpUrlFromShareIntent(deps.getInputs().shareIntent)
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
    !deps.getInputs().isReady &&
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
      deps.getInputs().resetShareIntent();
    }
    return () => {
      deps.share.shareIntentRequest.cancel();
    };
  }
  const inputs = deps.getInputs();
  const apiUrl = getNativeApiUrl(deps);
  const finish = (sharedItems: MobileSharedPayloadItem[]) => {
    if (fileSignature && apiUrl !== getNativeApiUrl(deps)) return;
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
      deps.getInputs().hasShareIntent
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
        apiUrl: getNativeApiUrl(deps),
        accountGeneration: deps.share.shareAccountGeneration,
        cancelled: false,
      };
      forwardSharedItems(
        deps,
        [{ kind: "image-placeholder", id: placeholderId }],
        share,
      );
      deps.getInputs().resetShareIntent();
      void completeSharedImageUrl(deps, sharedIntentUrl, share);
      return;
    }
    if (
      (hasDashboardFileShareIntent(deps) ||
        sharedDashboardFileItems.length > 0) &&
      deps.getInputs().hasShareIntent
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
        const recipientUserId = deps.share.shareAccountId;
        forwardSharedItems(
          deps,
          recipientUserId
            ? sharedDashboardFileItems.map((item) => ({
                ...item,
                recipientUserId,
              }))
            : sharedDashboardFileItems,
        );
        deps.getInputs().resetShareIntent();
      }
      return;
    }
    if (firstSharedUrl && deps.getInputs().hasShareIntent) {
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
      deps.getInputs().resetShareIntent();
      return;
    }
    if (sharedItems.length > 0 && deps.getInputs().hasShareIntent) {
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
      if (!deps.getState().currentWebViewUrl) {
        openDashboardInMainWebView(deps);
      }
      forwardSharedItems(deps, sharedItems);
      deps.getInputs().resetShareIntent();
      return;
    }
    if (deps.getInputs().hasShareIntent && isRouteParamShareKey) {
      return;
    }
    if (!routeParamHttpUrl) {
      if (
        !deps.getState().currentWebViewUrl &&
        !signal.aborted &&
        getRawOAuthCallbackUrl(deps) != null &&
        shouldLoadInitialMainWebView(deps)
      ) {
        const resolvedInitialWebViewUrl =
          initialWebViewUrl(deps) ?? getMobileDashboardUrl(deps);
        openUrlInMainWebView(deps, resolvedInitialWebViewUrl);
      }
      return;
    }
    if (deps.share.lastHandledRouteParamUrl === routeParamHttpUrl) {
      return;
    }
    deps.share.lastHandledRouteParamUrl = routeParamHttpUrl;
    openSharedUrlImmediately(deps, routeParamHttpUrl);
  };
  void runTask({
    name: "readSharedFiles",
    deps,
    signal,
    task: () =>
      Effect.gen(function* () {
        const items = inputs.hasShareIntent
          ? yield* extractForwardableShareItems(
              inputs.shareIntent,
              deps.services.nativeSharedFile,
            )
          : [];
        finish(items);
      }).pipe(Effect.onExit(reportReadFailure(deps.services.errorHandling))),
  }).then(() => {
    if (deps.share.inFlightFileShare?.signal === signal) {
      deps.share.inFlightFileShare = null;
    }
  });
  return () => {
    deps.share.shareIntentRequest.cancel();
  };
};

// Cancellation is normal. A reader defect still needs a report if the intent changed.
function reportReadFailure(
  errorHandling: WelcomeScreenContext["services"]["errorHandling"],
) {
  return (exit: Exit.Exit<void>) =>
    Effect.sync(() => {
      if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
        errorHandling.captureError(Cause.squash(exit.cause), {
          context: "mobile-share:read-files",
          errorClass: "yellow",
        });
      }
    });
}

const openDashboardForForwardedShareFiles = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getState" | "setState" | "child" | "main"
  >,
) => {
  deps.child.pendingChildWebViewOpen = null;
  deps.main.dashboardReturnState = null;
  setPendingSharedSaveUrl(deps, null);
  setNativeShareSavePageLoadingState(deps, null);
  setSaveUrlRequestFailureState(deps, null);
  setSaveUrlSentPillState(deps, null);
  setChildWebViewState(deps, null);
  setMainWebViewError(deps, null);
  if (isMainWebViewOnDashboard(deps)) {
    return;
  }
  deps.main.latestMainNavigationState = null;
  openDashboardInMainWebView(deps);
};
const openSharedUrlImmediately = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "child"
    | "main"
    | "runtime"
    | "save"
    | "auth"
  >,
  url: string,
) => {
  deps.setState({
    sharedSavePage:
      deps.getState().sharedSavePage?.url === url
        ? deps.getState().sharedSavePage
        : { id: createMobileSaveUrlRequestId(), url },
    pendingSharedSaveUrl: url,
  });
  startPendingSharedSaveRequest(deps);
  deps.save.nativeShareSaveCompletedForCurrentChild = false;
  deps.child.pendingChildWebViewOpen = null;
  if (shouldSkipMobileSharePageTools(url)) {
    deps.main.dashboardReturnState = null;
    resetChildContentScriptInjectionState(deps);
    setNativeShareSavePageLoadingState(deps, "saving");
    setChildRuntimeErrorMessage(deps, null);
    setSaveUrlRequestFailureState(deps, null);
    setSaveUrlSentPillState(deps, null);
    setChildWebViewState(deps, null);
    setMainWebViewError(deps, null);
    if (!isMainWebViewOnDashboard(deps)) {
      deps.main.latestMainNavigationState = null;
      openDashboardInMainWebView(deps);
    }
    return;
  }
  deps.main.dashboardReturnState = createMobileDashboardReturnState({
    dashboardUrl: getMobileDashboardUrl(deps),
    openedUrl: url,
    returnToDashboard: true,
  });
  setNativeShareSavePageLoadingState(deps, "saving");
  setSaveUrlRequestFailureState(deps, null);
  setSaveUrlSentPillState(deps, null);
  deps.child.childMainFrameUrl = null;
  deps.child.childMainFrameTitle = null;
  deps.setState({
    childWebViewState: createInitialSharedUrlChildWebViewState(url),
    childDocumentReadyState: null,
    shouldMountChildWebView: false,
  });
  prepareChildRuntimeForUrl(deps, url);
  setMainWebViewError(deps, null);
};
