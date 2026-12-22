import {
  type MobileBrowserNavigationStateMessage,
  type MobileSidebarChunksRequestMessage,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { buildMobileContentScriptInjectionScript } from "../utils/web-view-injected-scripts";
import {
  buildMobileSidebarChunksFailureScript,
  buildMobileSidebarChunksInjectionScript,
  MOBILE_CONTENT_SCRIPT_RETRY_INTERVAL_MS,
} from "../utils/content-script-injection-scripts";
import { shouldInjectMobileContentScriptIntoUrl } from "../utils/web-view-urls";
import { CHILD_CHUNK_REQUESTS_IN_FLIGHT_MAX } from "./welcome-screen-helpers";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import { logMobileShareStartup } from "./mobile-share-startup-log";
import {
  getEffectiveNativeAuthSession,
  getHostEnvironment,
  getMobileContentScriptRuntimeVersion,
  getMobileDashboardUrl,
  isNativeDesktop,
} from "./native-session-values";
import { setChildRuntimeErrorMessage } from "./welcome-screen-state-updates";
import { allowChildErrorReport } from "./web-view-error-reports";

/** Injection of the content script runtime and its chunks into the website view. */
export type ChildContentScriptInjectionDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "services"
  | "setState",
  "child" | "main" | "runtime"
>;

/**
 * Loads the drawer chunks that the child page's chunk registry asked for
 * and injects them. Like the drawer, the source is read from disk for each
 * request and never kept in state.
 */
export const injectSidebarChunksIntoChildWebView = (
  deps: ChildContentScriptInjectionDeps,
  message: MobileSidebarChunksRequestMessage,
): void => {
  if (deps.base.getSignal().aborted || !deps.base.getState().childWebViewState)
    return;
  const signal = deps.base.getSignal();
  // The website can post chunk requests too: a document gets a few at
  // a time, and each reads every chunk once (see the cache).
  const documentKey = deps.child.childDocumentKey;
  const webView = deps.base.getInputs().childWebViewRef.current;
  const isCurrentDocument = () =>
    !signal.aborted &&
    deps.base.getState().childWebViewState != null &&
    deps.child.childDocumentKey === documentKey &&
    deps.base.getInputs().childWebViewRef.current === webView;
  if (deps.child.childChunkRequests.documentKey !== documentKey) {
    deps.child.childChunkRequests = { documentKey, inFlight: 0 };
  }
  if (
    deps.child.childChunkRequests.inFlight >= CHILD_CHUNK_REQUESTS_IN_FLIGHT_MAX
  ) {
    deps.base.getInputs().childWebViewRef.current?.injectJavaScript(
      buildMobileSidebarChunksFailureScript({
        requestId: message.requestId,
        message: "Too many chunk requests at once",
      }),
    );
    return;
  }
  deps.child.childChunkRequests.inFlight += 1;
  // A development source has no cached version; use the ready one.
  const runtimeVersion = message.runtimeVersion?.startsWith("dev-source:")
    ? undefined
    : message.runtimeVersion;
  void (async () => {
    const chunksSource = await deps.base
      .getInputs()
      .background.mobileContentScriptCache.getDrawerChunksSource(
        message.chunkIds,
        runtimeVersion,
      );
    if (!isCurrentDocument()) return;
    webView?.injectJavaScript(
      buildMobileSidebarChunksInjectionScript({
        chunksSource,
        requestId: message.requestId,
        runtimeVersion: message.runtimeVersion,
      }),
    );
  })()
    .catch((error: unknown) => {
      if (!isCurrentDocument()) return;
      if (allowChildErrorReport(deps)) {
        deps.base.services.errorHandling.captureError(error, {
          context: "child-webview:sidebar-runtime-chunks-load",
          errorClass: "yellow",
        });
      }
      webView?.injectJavaScript(
        buildMobileSidebarChunksFailureScript({
          requestId: message.requestId,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    })
    .finally(() => {
      if (deps.child.childChunkRequests.documentKey === documentKey) {
        deps.child.childChunkRequests.inFlight -= 1;
      }
    });
};
export const injectChildContentScriptWhenReady = (
  deps: ChildContentScriptInjectionDeps,
): void => {
  const childWebViewState = deps.base.getState().childWebViewState;
  const childDocumentReadyState = deps.base.getState().childDocumentReadyState;
  const childUrl = childDocumentReadyState?.url;
  const shouldInjectUrl = childUrl
    ? shouldInjectMobileContentScriptIntoUrl(
        childUrl,
        getMobileDashboardUrl(deps.base),
      )
    : false;
  if (childWebViewState) {
    const gateLogKey = [
      childUrl ?? "",
      childWebViewState.url,
      childWebViewState.openedUrl,
      childWebViewState.isLoading ? "loading" : "loaded",
      childDocumentReadyState?.documentId ?? "no-document",
      deps.base.getState().mobileContentScriptSource ? "source" : "no-source",
      shouldInjectUrl ? "injectable" : "not-injectable",
      childWebViewState.isRuntimeReady ? "ready" : "not-ready",
    ].join("|");
    if (deps.runtime.lastChildRuntimeInjectionGateLogKey !== gateLogKey) {
      deps.runtime.lastChildRuntimeInjectionGateLogKey = gateLogKey;
      logMobileShareStartup("child runtime gate", {
        childUrl,
        configuredChildUrl: childWebViewState.url,
        openedUrl: childWebViewState.openedUrl,
        childIsLoading: childWebViewState.isLoading,
        childIsRuntimeReady: childWebViewState.isRuntimeReady,
        childDocumentId: childDocumentReadyState?.documentId ?? null,
        hasEffectiveNativeAuthSession:
          getEffectiveNativeAuthSession(deps.base) != null,
        hasMobileContentScriptSource:
          deps.base.getState().mobileContentScriptSource != null,
        shouldInjectUrl,
        runtimeVersion: getMobileContentScriptRuntimeVersion(
          deps.base,
          deps.base.getState(),
        ),
      });
    }
  }
  if (
    !childWebViewState ||
    !childDocumentReadyState ||
    !childUrl ||
    !deps.base.getState().mobileContentScriptSource ||
    !shouldInjectUrl
  ) {
    return;
  }
  injectMobileContentScriptIntoChildWebView(
    deps,
    childUrl,
    childDocumentReadyState.documentId,
  );
};
export const resetChildContentScriptInjectionState = (
  deps: ChildContentScriptInjectionDeps,
) => {
  deps.child.childWebViewHasOpenOverlay = false;
  deps.runtime.lastChildContentScriptInjection = null;
  deps.runtime.failedChildContentScriptInjection = null;
  deps.runtime.childContentScriptInjectionAttempt = null;
  setChildRuntimeErrorMessage(deps.base, null);
};
export const buildChildNavigationStateForContentScript = (
  deps: ChildContentScriptInjectionDeps,
  message: MobileBrowserNavigationStateMessage,
): MobileBrowserNavigationStateMessage => {
  return {
    ...message,
    canGoBack: message.canGoBack || deps.main.dashboardReturnState != null,
  };
};
export const injectMobileContentScriptIntoChildWebView = (
  deps: ChildContentScriptInjectionDeps,
  url: string | null | undefined,
  documentId: string,
) => {
  if (!url) {
    return;
  }
  if (
    !shouldInjectMobileContentScriptIntoUrl(
      url,
      getMobileDashboardUrl(deps.base),
    )
  ) {
    return;
  }
  const now = Date.now();
  const mobileContentScriptSource =
    deps.base.getState().mobileContentScriptSource;
  if (!mobileContentScriptSource) {
    if (
      now - deps.runtime.lastChildContentScriptRetryAt >=
      MOBILE_CONTENT_SCRIPT_RETRY_INTERVAL_MS
    ) {
      deps.runtime.lastChildContentScriptRetryAt = now;
      void deps.base
        .getInputs()
        .background.mobileContentScriptCache.refreshIfStale("manual");
    }
    return;
  }
  const runtimeTargetUrl =
    deps.base.getState().childWebViewState?.openedUrl ?? url;
  const injectionKey = `${documentId}:${runtimeTargetUrl}:${deps.base.getState().mobileContentScriptSourceKey}:${getMobileContentScriptRuntimeVersion(deps.base, deps.base.getState()) ?? ""}`;
  if (
    deps.runtime.injectedChildDocumentKey === injectionKey ||
    deps.runtime.failedChildContentScriptInjection === injectionKey
  ) {
    return;
  }
  const previousInjectionKey = deps.runtime.lastChildContentScriptInjection;
  if (
    deps.base.getState().childWebViewState?.isRuntimeReady &&
    previousInjectionKey === injectionKey
  ) {
    return;
  }
  const childWebView = deps.base.getInputs().childWebViewRef.current;
  if (!childWebView) {
    return;
  }
  const previousAttempt = deps.runtime.childContentScriptInjectionAttempt;
  const attempt =
    previousAttempt?.key === injectionKey
      ? previousAttempt
      : {
          key: injectionKey,
          count: 0,
          firstAttemptAt: now,
          lastAttemptAt: 0,
          reportedStalled: false,
        };
  if (attempt.count > 0 && previousInjectionKey === injectionKey) {
    deps.runtime.childContentScriptInjectionAttempt = attempt;
    return;
  }
  attempt.count += 1;
  attempt.lastAttemptAt = now;
  deps.runtime.childContentScriptInjectionAttempt = attempt;
  deps.runtime.lastChildContentScriptInjection = injectionKey;
  deps.runtime.injectedChildDocumentKey = injectionKey;
  deps.runtime.failedChildContentScriptInjection = null;
  setChildRuntimeErrorMessage(deps.base, null);
  const shouldCleanupExistingRuntime = attempt.reportedStalled;
  logMobileShareStartup("child runtime injecting", {
    url,
    runtimeTargetUrl,
    attemptCount: attempt.count,
    shouldCleanupExistingRuntime,
    runtimeVersion: getMobileContentScriptRuntimeVersion(
      deps.base,
      deps.base.getState(),
    ),
    hasEffectiveNativeAuthSession:
      getEffectiveNativeAuthSession(deps.base) != null,
  });
  childWebView.injectJavaScript(
    buildMobileContentScriptInjectionScript({
      mobileContentScriptSource,
      runtimeVersion: getMobileContentScriptRuntimeVersion(
        deps.base,
        deps.base.getState(),
      ),
      cleanupExisting: shouldCleanupExistingRuntime,
      savedUrl: deps.base.getState().childWebViewState?.savedUrl,
      hostEnvironment: getHostEnvironment(
        deps.base,
        deps.base.getInputs().windowDimensions,
      ),
      forceDesktopSidebarLayout: isNativeDesktop(deps.base),
    }),
  );
};
