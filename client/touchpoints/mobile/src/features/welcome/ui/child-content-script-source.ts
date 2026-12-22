import { MOBILE_CONTENT_SCRIPT_DEV_REFRESH_INTERVAL_MS } from "../utils/content-script-injection-scripts";
import { shouldInjectMobileContentScriptIntoUrl } from "../utils/web-view-urls";
import { MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE } from "./welcome-screen-helpers";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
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

/** The content script source for the website view: cache, load, refresh and failures. */
export type ChildContentScriptSourceDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "services"
  | "setState"
  | "registerCleanup",
  "child" | "main" | "runtime"
>;

/**
 * Starts the runtime cache for the child web view and reads the runtime
 * from disk. Only an open child web view holds the source in memory.
 */
export const startMobileContentScriptCache = (
  deps: ChildContentScriptSourceDeps,
): void => {
  if (deps.base.getSignal().aborted) return;
  if (deps.runtime.hasStartedContentScriptCache) {
    loadMobileContentScriptSource(deps);
    return;
  }
  deps.runtime.hasStartedContentScriptCache = true;
  const signal = deps.base.getSignal();
  let devRefreshInterval: ReturnType<typeof setInterval> | undefined;
  loadMobileContentScriptSource(deps);
  if (deps.base.services.nativeRuntime.isDevelopment) {
    devRefreshInterval = setInterval(() => {
      if (signal.aborted) return;
      void deps.base
        .getInputs()
        .background.mobileContentScriptCache.refreshIfStale("manual");
    }, MOBILE_CONTENT_SCRIPT_DEV_REFRESH_INTERVAL_MS);
  }
  const unsubscribeContentScript = deps.base
    .getInputs()
    .background.mobileContentScriptCache.subscribe((runtimeVersion) => {
      if (signal.aborted) return;
      // An open page keeps the runtime it holds: injecting a
      // new version reloads it. The next open reads the new one.
      if (
        deps.base.getState().childWebViewState &&
        deps.base.getState().mobileContentScriptSource
      ) {
        return;
      }
      setMobileContentScriptManifestRuntimeVersion(deps.base, runtimeVersion);
      if (deps.base.getState().childWebViewState) {
        loadMobileContentScriptSource(deps, { reload: true });
      }
    });
  deps.base.registerCleanup(() => {
    deps.runtime.hasStartedContentScriptCache = false;
    if (devRefreshInterval) {
      clearInterval(devRefreshInterval);
    }
    unsubscribeContentScript();
  });
};
export const loadMobileContentScriptSource = (
  deps: ChildContentScriptSourceDeps,
  options: { reload?: boolean } = {},
): void => {
  if (
    deps.base.getSignal().aborted ||
    (!options.reload &&
      (deps.base.getState().mobileContentScriptSource ||
        deps.runtime.isLoadingMobileContentScriptSource))
  ) {
    return;
  }
  const signal = deps.base.getSignal();
  const load = ++deps.runtime.mobileContentScriptSourceLoad;
  deps.runtime.isLoadingMobileContentScriptSource = true;
  deps.base.setState({
    loadContentScriptState: "running",
    loadContentScriptError: null,
  });
  void (async () => {
    await deps.base
      .getInputs()
      .background.mobileContentScriptCache.initialize();
    if (signal.aborted) return;
    let runtime = await deps.base
      .getInputs()
      .background.mobileContentScriptCache.getReadyRuntime();
    if (signal.aborted || load !== deps.runtime.mobileContentScriptSourceLoad) {
      return;
    }
    if (!runtime) {
      // The cache reports why a refresh fails; here the person learns of it.
      await deps.base
        .getInputs()
        .background.mobileContentScriptCache.refreshIfStale("manual");
      if (
        signal.aborted ||
        load !== deps.runtime.mobileContentScriptSourceLoad
      ) {
        return;
      }
      runtime = await deps.base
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
      deps.base.setState({
        loadContentScriptState: "error",
        loadContentScriptError: MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE,
      });
      showChildRuntimeSourceUnavailable(deps);
      return;
    }
    setMobileContentScriptManifestRuntimeVersion(deps.base, runtime.version);
    deps.base.setState({ loadContentScriptState: "success" });
    // Without a child web view the source stays on disk; opening one
    // reads it again.
    if (deps.base.getState().childWebViewState) {
      setMobileContentScriptSource(deps.base, runtime.source);
      // A later refresh brought the runtime the reader was missing.
      if (
        deps.base.getState().childRuntimeErrorMessage ===
        MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE
      ) {
        setChildRuntimeErrorMessage(deps.base, null);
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
      deps.base.services.errorHandling.captureError(error, {
        context: "child-webview:sidebar-runtime-source-load",
        errorClass: "yellow",
      });
      deps.base.setState({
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
  deps: ChildContentScriptSourceDeps,
): void => {
  if (deps.base.getState().childWebViewState) return;
  deps.runtime.mobileContentScriptSourceLoad += 1;
  deps.runtime.isLoadingMobileContentScriptSource = false;
  if (deps.base.getState().mobileContentScriptSource) {
    setMobileContentScriptSource(deps.base, null);
  }
};
export const refreshChildContentScriptSourceIfMissing = (
  deps: ChildContentScriptSourceDeps,
) => {
  const childUrl =
    deps.base.getState().childWebViewState?.navigationState?.url ??
    deps.base.getState().childWebViewState?.url ??
    deps.base.getState().childWebViewState?.openedUrl;
  if (
    !childUrl ||
    !shouldInjectMobileContentScriptIntoUrl(
      childUrl,
      getMobileDashboardUrl(deps.base),
    ) ||
    deps.base.getState().mobileContentScriptSource
  ) {
    return;
  }
  refreshMobileContentScriptForChildUrl(deps, childUrl);
};
export const refreshMobileContentScriptForChildUrl = (
  deps: ChildContentScriptSourceDeps,
  url: string,
) => {
  if (
    !shouldInjectMobileContentScriptIntoUrl(
      url,
      getMobileDashboardUrl(deps.base),
    )
  ) {
    return;
  }
  deps.runtime.lastChildContentScriptRetryAt = Date.now();
  const signal = deps.base.getSignal();
  void (async () => {
    try {
      const cache = deps.base.getInputs().background.mobileContentScriptCache;
      // A ready runtime opens the page at once; its manifest is
      // checked only when stale, and a new version waits for the
      // next open. Without one, the manifest is fetched now.
      if (await cache.getReadySource()) {
        if (signal.aborted) return;
        await cache.refreshIfStale("page-open");
        return;
      }
      if (signal.aborted) return;
      await cache.refreshIfStale("manual");
      if (signal.aborted) return;
      const readySource = await cache.getReadySource();
      if (signal.aborted || readySource) {
        return;
      }
      if (deps.runtime.lastChildContentScriptUnavailableReport === url) {
        showChildRuntimeSourceUnavailable(deps);
        return;
      }
      deps.runtime.lastChildContentScriptUnavailableReport = url;
      deps.base.services.errorHandling.captureError(
        new Error("Mobile sidebar runtime source unavailable"),
        {
          context: "child-webview:sidebar-runtime-source-unavailable",
          errorClass: "yellow",
        },
      );
      showChildRuntimeSourceUnavailable(deps);
    } catch (error) {
      deps.base.services.errorHandling.captureError(error, {
        context: "child-webview:sidebar-runtime-refresh",
        errorClass: "yellow",
      });
      if (!signal.aborted) showChildRuntimeSourceUnavailable(deps);
    }
  })();
};
export const prepareChildRuntimeForUrl = (
  deps: ChildContentScriptSourceDeps,
  url: string,
) => {
  startMobileContentScriptCache(deps);
  resetChildContentScriptInjectionState(deps);
  setChildRuntimeErrorMessage(deps.base, null);
  refreshMobileContentScriptForChildUrl(deps, url);
};
export const failSavedChildRuntime = (
  deps: ChildContentScriptSourceDeps,
  errorMessage: string,
) => {
  const childWebViewState = deps.base.getState().childWebViewState;
  if (
    deps.base.getState().nativeShareSavePageLoadingState !== "saved" ||
    !childWebViewState
  ) {
    return;
  }
  logMobileShareStartup("child runtime failed after save", {
    errorMessage,
    childUrl: childWebViewState.url,
    childNavigationUrl: childWebViewState.navigationState?.url,
    hasEffectiveNativeAuthSession:
      getEffectiveNativeAuthSession(deps.base) != null,
  });
  setChildRuntimeErrorMessage(deps.base, errorMessage);
};
/** The reader opened without its sidebar runtime: tell the person, in the share flow as before. */
export const showChildRuntimeSourceUnavailable = (
  deps: ChildContentScriptSourceDeps,
) => {
  if (
    deps.base.getState().nativeShareSavePageLoadingState != null ||
    deps.base.getState().sharedSavePage != null
  ) {
    failSavedChildRuntime(deps, "Saved, but the page tools failed to load.");
    return;
  }
  if (!deps.base.getState().childWebViewState) {
    return;
  }
  setChildRuntimeErrorMessage(deps.base, MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE);
};
