import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  MobileBrowserNavigationStateMessage,
  MobileSidebarChunksRequestMessage,
} from "@app/common/features/mobile-browser/types";
import { buildMobileContentScriptInjectionScript } from "../utils/web-view-injected-scripts";
import {
  buildMobileSidebarChunksFailureScript,
  buildMobileSidebarChunksInjectionScript,
  MOBILE_CONTENT_SCRIPT_RETRY_INTERVAL_MS,
} from "../utils/content-script-injection-scripts";
import { shouldInjectMobileContentScriptIntoUrl } from "../utils/web-view-urls";
import { CHILD_CHUNK_REQUESTS_IN_FLIGHT_MAX } from "./welcome-screen-helpers";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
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

/**
 * Loads the drawer chunks that the child page's chunk registry asked for
 * and injects them. Like the drawer, the source is read from disk for each
 * request and never kept in state.
 */
export const injectSidebarChunksIntoChildWebView = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "getSignal" | "child"
  >,
  message: MobileSidebarChunksRequestMessage,
): void => {
  const signal = deps.getSignal();
  if (signal.aborted || !deps.getState().childWebViewState) return;
  // The website can post chunk requests too: a document gets a few at
  // a time, and each reads every chunk once (see the cache).
  const documentKey = deps.child.childDocumentKey;
  const webView = deps.getInputs().childWebViewRef.current;
  const isCurrentDocument = () =>
    deps.getState().childWebViewState != null &&
    deps.child.childDocumentKey === documentKey &&
    deps.getInputs().childWebViewRef.current === webView;
  if (deps.child.childChunkRequests.documentKey !== documentKey) {
    deps.child.childChunkRequests = { documentKey, inFlight: 0 };
  }
  const requests = deps.child.childChunkRequests;
  if (requests.inFlight >= CHILD_CHUNK_REQUESTS_IN_FLIGHT_MAX) {
    deps.getInputs().childWebViewRef.current?.injectJavaScript(
      buildMobileSidebarChunksFailureScript({
        requestId: message.requestId,
        message: "Too many chunk requests at once",
      }),
    );
    return;
  }
  requests.inFlight += 1;
  // A development source has no cached version; use the ready one.
  const runtimeVersion = message.runtimeVersion?.startsWith("dev-source:")
    ? undefined
    : message.runtimeVersion;
  const inject = Effect.gen(function* () {
    const chunksSource = yield* Effect.tryPromise({
      try: () =>
        deps
          .getInputs()
          .background.mobileContentScriptCache.getDrawerChunksSource(
            message.chunkIds,
            runtimeVersion,
          ),
      catch: (error) => error,
    });
    if (signal.aborted || !isCurrentDocument()) return;
    webView?.injectJavaScript(
      buildMobileSidebarChunksInjectionScript({
        chunksSource,
        requestId: message.requestId,
        runtimeVersion: message.runtimeVersion,
      }),
    );
  });
  void runBoundaryEffect(inject, { signal })
    .catch((error: unknown) => {
      if (signal.aborted || !isCurrentDocument()) return;
      if (allowChildErrorReport(deps)) {
        deps.services.errorHandling.captureError(error, {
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
      requests.inFlight -= 1;
    });
};
export const injectChildContentScriptWhenReady = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "runtime"
  >,
): void => {
  const childWebViewState = deps.getState().childWebViewState;
  const childDocumentReadyState = deps.getState().childDocumentReadyState;
  const childUrl = childDocumentReadyState?.url;
  const shouldInjectUrl = childUrl
    ? shouldInjectMobileContentScriptIntoUrl(
        childUrl,
        getMobileDashboardUrl(deps),
      )
    : false;
  if (childWebViewState) {
    const gateLogKey = [
      childUrl ?? "",
      childWebViewState.url,
      childWebViewState.openedUrl,
      childWebViewState.isLoading ? "loading" : "loaded",
      childDocumentReadyState?.documentId ?? "no-document",
      deps.getState().mobileContentScriptSource ? "source" : "no-source",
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
          getEffectiveNativeAuthSession(deps) != null,
        hasMobileContentScriptSource:
          deps.getState().mobileContentScriptSource != null,
        shouldInjectUrl,
        runtimeVersion: getMobileContentScriptRuntimeVersion(
          deps,
          deps.getState(),
        ),
      });
    }
  }
  if (
    !childWebViewState ||
    !childDocumentReadyState ||
    !childUrl ||
    !deps.getState().mobileContentScriptSource ||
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
  deps: Pick<
    WelcomeScreenContext,
    "getState" | "setState" | "child" | "runtime"
  >,
) => {
  deps.child.childWebViewHasOpenOverlay = false;
  deps.runtime.lastChildContentScriptInjection = null;
  deps.runtime.failedChildContentScriptInjection = null;
  deps.runtime.childContentScriptInjectionAttempt = null;
  setChildRuntimeErrorMessage(deps, null);
};
export const buildChildNavigationStateForContentScript = (
  deps: Pick<WelcomeScreenContext, "main">,
  message: MobileBrowserNavigationStateMessage,
): MobileBrowserNavigationStateMessage => {
  return {
    ...message,
    canGoBack: message.canGoBack || deps.main.dashboardReturnState != null,
  };
};
const injectMobileContentScriptIntoChildWebView = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "runtime"
  >,
  url: string | null | undefined,
  documentId: string,
) => {
  if (!url) {
    return;
  }
  if (
    !shouldInjectMobileContentScriptIntoUrl(url, getMobileDashboardUrl(deps))
  ) {
    return;
  }
  const now = Date.now();
  const mobileContentScriptSource = deps.getState().mobileContentScriptSource;
  if (!mobileContentScriptSource) {
    if (
      now - deps.runtime.lastChildContentScriptRetryAt >=
      MOBILE_CONTENT_SCRIPT_RETRY_INTERVAL_MS
    ) {
      deps.runtime.lastChildContentScriptRetryAt = now;
      void deps
        .getInputs()
        .background.mobileContentScriptCache.refreshIfStale("manual");
    }
    return;
  }
  const runtimeTargetUrl = deps.getState().childWebViewState?.openedUrl ?? url;
  const injectionKey = `${documentId}:${runtimeTargetUrl}:${deps.getState().mobileContentScriptSourceKey}:${getMobileContentScriptRuntimeVersion(deps, deps.getState()) ?? ""}`;
  if (
    deps.runtime.injectedChildDocumentKey === injectionKey ||
    deps.runtime.failedChildContentScriptInjection === injectionKey
  ) {
    return;
  }
  const previousInjectionKey = deps.runtime.lastChildContentScriptInjection;
  if (
    deps.getState().childWebViewState?.isRuntimeReady &&
    previousInjectionKey === injectionKey
  ) {
    return;
  }
  const childWebView = deps.getInputs().childWebViewRef.current;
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
  setChildRuntimeErrorMessage(deps, null);
  const shouldCleanupExistingRuntime = attempt.reportedStalled;
  logMobileShareStartup("child runtime injecting", {
    url,
    runtimeTargetUrl,
    attemptCount: attempt.count,
    shouldCleanupExistingRuntime,
    runtimeVersion: getMobileContentScriptRuntimeVersion(deps, deps.getState()),
    hasEffectiveNativeAuthSession: getEffectiveNativeAuthSession(deps) != null,
  });
  childWebView.injectJavaScript(
    buildMobileContentScriptInjectionScript({
      mobileContentScriptSource,
      runtimeVersion: getMobileContentScriptRuntimeVersion(
        deps,
        deps.getState(),
      ),
      cleanupExisting: shouldCleanupExistingRuntime,
      savedUrl: deps.getState().childWebViewState?.savedUrl,
      hostEnvironment: getHostEnvironment(
        deps,
        deps.getInputs().windowDimensions,
      ),
      forceDesktopSidebarLayout: isNativeDesktop(deps),
    }),
  );
};
