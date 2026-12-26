import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { MOBILE_CONTENT_SCRIPT_DEV_REFRESH_INTERVAL_MS } from "../utils/content-script-injection-scripts";
import { shouldInjectMobileContentScriptIntoUrl } from "../utils/web-view-urls";
import { MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE } from "./welcome-screen-helpers";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { logMobileShareStartup } from "./mobile-share-startup-log";
import {
  getEffectiveNativeAuthSession,
  getMobileDashboardUrl,
} from "./native-session-values";
import {
  setChildRuntimeErrorMessage,
  setMobileContentScriptManifestRuntimeVersion,
  setMobileContentScriptSource,
} from "./welcome-screen-state-updates";
import { resetChildContentScriptInjectionState } from "./child-content-script-injection";

/**
 * Starts the runtime cache for the child web view and reads the runtime
 * from disk. Only an open child web view holds the source in memory.
 */
export const startMobileContentScriptCache = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "runtime"
  >,
): void => {
  if (deps.getSignal().aborted) return;
  if (deps.runtime.hasStartedContentScriptCache) {
    loadMobileContentScriptSource(deps);
    return;
  }
  deps.runtime.hasStartedContentScriptCache = true;
  const signal = deps.getSignal();
  let devRefreshInterval: ReturnType<typeof setInterval> | undefined;
  loadMobileContentScriptSource(deps);
  if (deps.services.nativeRuntime.isDevelopment) {
    devRefreshInterval = setInterval(() => {
      if (signal.aborted) return;
      void deps
        .getInputs()
        .background.mobileContentScriptCache.refreshIfStale("manual");
    }, MOBILE_CONTENT_SCRIPT_DEV_REFRESH_INTERVAL_MS);
  }
  const unsubscribeContentScript = deps
    .getInputs()
    .background.mobileContentScriptCache.subscribe((runtimeVersion) => {
      if (signal.aborted) return;
      // An open page keeps the runtime it holds: injecting a
      // new version reloads it. The next open reads the new one.
      if (
        deps.getState().childWebViewState &&
        deps.getState().mobileContentScriptSource
      ) {
        return;
      }
      setMobileContentScriptManifestRuntimeVersion(deps, runtimeVersion);
      if (deps.getState().childWebViewState) {
        loadMobileContentScriptSource(deps, { reload: true });
      }
    });
  deps.registerCleanup(() => {
    deps.runtime.hasStartedContentScriptCache = false;
    if (devRefreshInterval) {
      clearInterval(devRefreshInterval);
    }
    unsubscribeContentScript();
  });
};
const loadMobileContentScriptSource = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "runtime"
  >,
  options: { reload?: boolean } = {},
): void => {
  if (
    deps.getSignal().aborted ||
    (!options.reload &&
      (deps.getState().mobileContentScriptSource ||
        deps.runtime.isLoadingMobileContentScriptSource))
  ) {
    return;
  }
  const signal = deps.getSignal();
  const load = ++deps.runtime.mobileContentScriptSourceLoad;
  deps.runtime.isLoadingMobileContentScriptSource = true;
  deps.setState({
    loadContentScriptState: "running",
    loadContentScriptError: null,
  });
  void (async () => {
    await deps.getInputs().background.mobileContentScriptCache.initialize();
    if (signal.aborted) return;
    let runtime = await deps
      .getInputs()
      .background.mobileContentScriptCache.getReadyRuntime();
    if (signal.aborted || load !== deps.runtime.mobileContentScriptSourceLoad) {
      return;
    }
    if (!runtime) {
      // The cache reports why a refresh fails; here the person learns of it.
      await deps
        .getInputs()
        .background.mobileContentScriptCache.refreshIfStale("manual");
      if (
        signal.aborted ||
        load !== deps.runtime.mobileContentScriptSourceLoad
      ) {
        return;
      }
      runtime = await deps
        .getInputs()
        .background.mobileContentScriptCache.getReadyRuntime();
      if (
        signal.aborted ||
        load !== deps.runtime.mobileContentScriptSourceLoad
      ) {
        return;
      }
    }
    if (!runtime) {
      deps.setState({
        loadContentScriptState: "error",
        loadContentScriptError: MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE,
      });
      showChildRuntimeSourceUnavailable(deps);
      return;
    }
    setMobileContentScriptManifestRuntimeVersion(deps, runtime.version);
    deps.setState({ loadContentScriptState: "success" });
    // Without a child web view the source stays on disk; opening one
    // reads it again.
    if (deps.getState().childWebViewState) {
      setMobileContentScriptSource(deps, runtime.source);
      // A later refresh brought the runtime the reader was missing.
      if (
        deps.getState().childRuntimeErrorMessage ===
        MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE
      ) {
        setChildRuntimeErrorMessage(deps, null);
      }
    }
  })()
    .catch((error: unknown) => {
      if (
        signal.aborted ||
        load !== deps.runtime.mobileContentScriptSourceLoad
      ) {
        return;
      }
      deps.services.errorHandling.captureError(error, {
        context: "child-webview:sidebar-runtime-source-load",
        errorClass: "yellow",
      });
      deps.setState({
        loadContentScriptState: "error",
        loadContentScriptError:
          error instanceof Error ? error.message : String(error),
      });
    })
    .finally(() => {
      if (load === deps.runtime.mobileContentScriptSourceLoad) {
        deps.runtime.isLoadingMobileContentScriptSource = false;
      }
    });
};
/** Drops the runtime source once no child web view needs it. */
export const releaseMobileContentScriptSource = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState" | "runtime">,
): void => {
  if (deps.getState().childWebViewState) return;
  deps.runtime.mobileContentScriptSourceLoad += 1;
  deps.runtime.isLoadingMobileContentScriptSource = false;
  if (deps.getState().mobileContentScriptSource) {
    setMobileContentScriptSource(deps, null);
  }
};
// Two opens can share both the URL and the same clock tick.
const childOpens = new WeakMap<WelcomeScreenContext["runtime"], symbol>();

const currentChildUrl = (deps: Pick<WelcomeScreenContext, "getState">) => {
  const child = deps.getState().childWebViewState;
  return child?.navigationState?.url ?? child?.url ?? child?.openedUrl;
};

export const refreshChildContentScriptSourceIfMissing = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "runtime"
  >,
) => {
  const childUrl = currentChildUrl(deps);
  if (
    !childUrl ||
    !shouldInjectMobileContentScriptIntoUrl(
      childUrl,
      getMobileDashboardUrl(deps),
    ) ||
    deps.getState().mobileContentScriptSource
  ) {
    return;
  }
  refreshMobileContentScriptForChildUrl(deps, childUrl);
};
const refreshMobileContentScriptForChildUrl = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "runtime"
  >,
  url: string,
) => {
  if (
    !shouldInjectMobileContentScriptIntoUrl(url, getMobileDashboardUrl(deps))
  ) {
    return;
  }
  deps.runtime.lastChildContentScriptRetryAt = Date.now();
  const signal = deps.getSignal();
  const open = childOpens.get(deps.runtime);
  const isCurrentOpen = () =>
    childOpens.get(deps.runtime) === open && currentChildUrl(deps) === url;
  const refresh = Effect.gen(function* () {
    const cache = deps.getInputs().background.mobileContentScriptCache;
    const readSource = Effect.tryPromise({
      try: () => cache.getReadySource(),
      catch: (error) => error,
    });
    const source = yield* readSource;
    if (signal.aborted || !isCurrentOpen()) return;
    // A ready runtime stays in use until the next open.
    yield* Effect.tryPromise({
      try: () => cache.refreshIfStale(source ? "page-open" : "manual"),
      catch: (error) => error,
    });
    if (source || signal.aborted || !isCurrentOpen()) return;
    const readySource = yield* readSource;
    if (readySource || signal.aborted || !isCurrentOpen()) return;
    if (deps.runtime.lastChildContentScriptUnavailableReport === url) {
      showChildRuntimeSourceUnavailable(deps);
      return;
    }
    deps.runtime.lastChildContentScriptUnavailableReport = url;
    reportRuntimeError(
      deps.services.errorHandling,
      new Error("Mobile sidebar runtime source unavailable"),
      "child-webview:sidebar-runtime-source-unavailable",
    );
    showChildRuntimeSourceUnavailable(deps);
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        reportRuntimeError(
          deps.services.errorHandling,
          Cause.squash(cause),
          "child-webview:sidebar-runtime-refresh",
        );
        if (signal.aborted || !isCurrentOpen()) return;
        showChildRuntimeSourceUnavailable(deps);
      }),
    ),
  );
  void runBoundaryEffect(refresh);
};

// A failed shared refresh still needs a report after the child closes.
function reportRuntimeError(
  errorHandling: WelcomeScreenContext["services"]["errorHandling"],
  error: unknown,
  context: string,
) {
  errorHandling.captureError(error, { context, errorClass: "yellow" });
}

export const prepareChildRuntimeForUrl = (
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
    | "runtime"
  >,
  url: string,
) => {
  childOpens.set(deps.runtime, Symbol());
  startMobileContentScriptCache(deps);
  resetChildContentScriptInjectionState(deps);
  setChildRuntimeErrorMessage(deps, null);
  refreshMobileContentScriptForChildUrl(deps, url);
};
export const failSavedChildRuntime = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState"
  >,
  errorMessage: string,
) => {
  const childWebViewState = deps.getState().childWebViewState;
  if (
    deps.getState().nativeShareSavePageLoadingState !== "saved" ||
    !childWebViewState
  ) {
    return;
  }
  logMobileShareStartup("child runtime failed after save", {
    errorMessage,
    childUrl: childWebViewState.url,
    childNavigationUrl: childWebViewState.navigationState?.url,
    hasEffectiveNativeAuthSession: getEffectiveNativeAuthSession(deps) != null,
  });
  setChildRuntimeErrorMessage(deps, errorMessage);
};
/** The reader opened without its sidebar runtime: tell the person, in the share flow as before. */
const showChildRuntimeSourceUnavailable = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState"
  >,
) => {
  if (
    deps.getState().nativeShareSavePageLoadingState != null ||
    deps.getState().sharedSavePage != null
  ) {
    failSavedChildRuntime(deps, "Saved, but the page tools failed to load.");
    return;
  }
  if (!deps.getState().childWebViewState) {
    return;
  }
  setChildRuntimeErrorMessage(deps, MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE);
};
