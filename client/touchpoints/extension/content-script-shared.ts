import { Cause, Effect, Exit, Fiber, Result } from "effect";
import { tryAsync } from "@/features/global-ui-state/ui/content-script-save-helpers";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import {
  isFatalRpcRuntimeChannelError,
  WebExtensionRpcTransport,
} from "@/features/web-extension-rpc/utils/transports/web-extension";
import { setupContentScriptServices } from "@/features/core/live/services/content-script";
import type { InPageRpcErrorHandler } from "@/features/in-page-ui/types";
import { createMount } from "@/features/in-page-ui/ui/shadow-dom-mount";
import type { SettingsBackgroundEvent } from "@/features/settings/logic/types";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import {
  isMemexTutorialPage,
  isMemexUrl,
  isViewerProxyUrl,
} from "@/features/core/utils/memex-url-utils";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import {
  applyUIThemeToDocument,
  resolveUIThemePreference,
} from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { initializeExtensionBackendProfile } from "@/features/self-hosting/utils/extension/backend-profiles";
import { setupExtensionBackendProfileConfig } from "@/features/core/live/setup-extension-backend-profiles";
import { isConfiguredExternalOriginSync } from "@/features/self-hosting/utils/extension/configured-external-origins";
import { installBlockedUrlRecovery } from "./content-script-blocked-url-recovery";
import {
  isReadAmazonPage,
  setupKindleImportInContentScript,
} from "./content-script-kindle-import";
import {
  formatRpcErrorContext,
  serializeErrorEvent,
} from "./content-script-error-reports";
import {
  addInstalledMarker,
  mountMemexPageBridges,
} from "./content-script-page-bridges";
import { checkAndShowPermissionRequest } from "./content-script-permission-request";
import { addSideBySideStyles } from "./content-script-side-by-side-styles";
import { createSiteTools } from "./content-script-site-tools";
import {
  setupInstagramInteractions,
  setupTwitterInteractions,
} from "./content-script-social-interactions";
import { followUiReadiness } from "./content-script-ui-readiness";
import { loadStoredThemePreference } from "./content-script-stored-theme";
import { startTutorialSession } from "./content-script-tutorial-session";
import type {
  ContentScriptMainOptions,
  ContentScriptUiMountContext,
  MountedInPageUi,
} from "./content-script-ui-types";
import {
  isDefaultBlockedContentScriptUrl,
  isTopWindow,
} from "./content-script-url-policy";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupSelfHostedPairingContentBridge } from "@/features/self-hosting/utils/extension/pairing-content-bridge";
import { setupExtensionCommandContentBridge } from "@/features/web-extension-api/utils/content-script-command-bridge";
import { bindScrollbarPreference } from "@/features/ui-scrollbars/utils/preference";

const logger = new ConsoleLoggerService({ minLevel: "debug" });
setupExtensionBackendProfileConfig();

export async function main(options: ContentScriptMainOptions) {
  // oxlint-disable-next-line typescript/no-explicit-any
  const global = globalThis as any;
  if (
    global["__memex_content_script_running"] ||
    global["__memex_content_script_main_in_flight"]
  ) {
    return;
  }
  if (typeof global["__memex_cleanup"] === "function") {
    try {
      global["__memex_cleanup"]();
    } catch (error) {
      logger.error("Failed to run previous memex cleanup", { error });
    }
    delete global["__memex_content_script_running"];
  }

  const controller = new AbortController();
  const cancelStartup = () => {
    if (global["__memex_cleanup"] === cancelStartup) controller.abort();
  };
  global["__memex_cleanup"] = cancelStartup;
  const startup = Effect.runPromiseExit(
    Effect.gen(() => runContentScriptMain(options, controller)),
    { signal: controller.signal },
  ).then((exit) => {
    if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
      throw Cause.squash(exit.cause);
    }
  });
  global["__memex_content_script_main_in_flight"] = startup;
  try {
    await startup;
  } catch (error) {
    if (typeof global["__memex_cleanup"] === "function") {
      try {
        global["__memex_cleanup"](error);
      } catch (cleanupError) {
        logger.error("Failed to clean up content script after startup error", {
          error: cleanupError,
        });
      }
    } else {
      delete global["__memex_content_script_running"];
    }
    throw error;
  } finally {
    if (global["__memex_cleanup"] === cancelStartup)
      delete global["__memex_cleanup"];
    delete global["__memex_content_script_main_in_flight"];
  }
}

function* runContentScriptMain(
  options: ContentScriptMainOptions,
  controller: AbortController,
) {
  const { signal } = controller;
  const { standby } = options;
  yield* tryAsync(() => initializeExtensionBackendProfile());
  const runtimeConfig = createAppRuntimeConfig();
  // oxlint-disable-next-line typescript/no-explicit-any
  const global = globalThis as any;
  delete global["__memex_content_script_startup_error"];
  if (global["__memex_content_script_running"]) {
    return;
  }

  const shouldRunOnUrl = (url: string): boolean =>
    !isDefaultBlockedContentScriptUrl(url) &&
    (!isMemexUrl(url) || isMemexTutorialPage(url));

  const waitForAllowedUrl = () => {
    global["__memex_content_script_running"] = true;
    const cleanupRecovery = installBlockedUrlRecovery({
      shouldRunOnUrl,
      resume: () => {
        const startup = global["__memex_content_script_main_in_flight"] as
          Promise<void> | undefined;
        void Promise.resolve(startup)
          .then(() => {
            if (global["__memex_cleanup"] === stopRecovery) {
              stopRecovery();
              return main({ ...options, standby: undefined });
            }
          })
          .catch((error) => {
            console.error("Failed to resume content script:", error);
          });
      },
    });
    const stopRecovery = () => {
      cleanupRecovery();
      delete global["__memex_content_script_running"];
      delete global["__memex_cleanup"];
    };
    global["__memex_cleanup"] = stopRecovery;
  };

  // isMemexUrl also matches tunnel and subdomain hosts, and a proxied page
  // keeps the app host in its URL. Neither may reach the page bridges.
  const canMountMemexPageBridges = () =>
    isConfiguredExternalOriginSync(window.location.href) &&
    !isViewerProxyUrl(window.location.href);

  if (isMemexUrl(window.location.href)) addInstalledMarker();

  const isTopFrame = isTopWindow();

  if (!shouldRunOnUrl(window.location.href)) {
    if (isMemexUrl(window.location.href) && isTopFrame) {
      if (!canMountMemexPageBridges()) {
        return;
      }

      const cleanupPageBridges = mountMemexPageBridges(logger);
      global["__memex_content_script_running"] = true;
      global["__memex_cleanup"] = () => {
        cleanupPageBridges();
        document.getElementById("memex-installed")?.remove();
        delete global["__memex_content_script_running"];
        delete global["__memex_cleanup"];
      };
    } else if (isTopFrame) {
      waitForAllowedUrl();
    }
    return;
  }

  // Embedded frames get only the probe in pdf-probe.js.
  if (!isTopFrame) {
    return;
  }

  global["__memex_content_script_running"] = true;

  let globalLogic: ContentScriptGlobalUILogic;
  let currentUi: MountedInPageUi | null = null;
  let currentUiVersion: string | null = null;
  let lastFailedUiVersion: string | null = null;
  let reloadChain = Promise.resolve();
  let previousObservedUrl = window.location.href;
  const originalPushState = window.history.pushState.bind(window.history);
  const originalReplaceState = window.history.replaceState.bind(window.history);

  const cleanups: (() => void | Promise<void>)[] = [];
  let reportStartupError: ((error: unknown) => void) | undefined;
  const unmountContentScript = (startupError?: unknown) => {
    if (signal.aborted) {
      return;
    }
    controller.abort();
    if (startupError !== undefined) {
      reportStartupError?.(startupError);
    }

    const reportCleanupError = (error: unknown) => {
      logger.error("Failed to unmount content script", { error });
    };
    for (const cleanup of cleanups.toReversed()) {
      try {
        void Promise.resolve(cleanup()).catch(reportCleanupError);
      } catch (error) {
        reportCleanupError(error);
      }
    }
    document.getElementById("memex-installed")?.remove();
    delete global["csServices"];
    delete global["bgModules"];
    delete global["globalLogic"];
    delete global["__memex_content_script_running"];
    delete global["__memex_cleanup"];
  };
  global["__memex_cleanup"] = unmountContentScript;
  cleanups.push(setupSelfHostedPairingContentBridge());

  const handleLocationChange = () => {
    const nextUrl = window.location.href;
    if (nextUrl === previousObservedUrl) {
      return;
    }
    previousObservedUrl = nextUrl;

    if (!shouldRunOnUrl(nextUrl)) {
      unmountContentScript();
      waitForAllowedUrl();
    }
  };

  const handleRpcTransportError: InPageRpcErrorHandler = (error, context) => {
    if (!isFatalRpcRuntimeChannelError(error)) {
      reportErrorToBackground({
        context: formatRpcErrorContext({
          prefix: "cs-rpc-failure:",
          ...context,
        }),
        errorClass: "red",
        error,
      });
    }
    if (globalLogic != null) {
      globalLogic.events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message:
          error instanceof Error ? error.message : "An unknown error occurred",
      });
    }
  };

  standby?.setRpcErrorHandler(handleRpcTransportError);
  const rpcTransport =
    standby?.rpcTransport ??
    new WebExtensionRpcTransport({
      enableFatalRuntimeChannelCircuitBreaker: true,
      onError: handleRpcTransportError,
    });
  cleanups.push(() => rpcTransport.destroy());
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);

  function reportErrorToBackground(params: {
    context: string;
    errorClass: "red" | "yellow" | "green";
    error: unknown;
  }) {
    if (rpcTransport.isFatalRuntimeChannelCircuitOpen()) {
      return;
    }

    void Promise.resolve(
      bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error: params.error,
        options: {
          context: params.context,
          errorClass: params.errorClass,
        },
      }),
    ).catch(() => undefined);
  }

  reportStartupError = (error) =>
    reportErrorToBackground({
      context: "cs-startup",
      errorClass: "red",
      error,
    });

  const emitUiReloadError = (error: unknown) => {
    logger.error("Failed to reload content-script UI", { error });

    reportErrorToBackground({
      context: "cs-hot-ui-reload",
      errorClass: "yellow",
      error,
    });

    if (globalLogic != null) {
      globalLogic.events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message:
          error instanceof Error ? error.message : "Failed to reload Memex UI",
      });
    }
  };

  const handleError = (event: ErrorEvent) => {
    reportErrorToBackground({
      context: "cs-global-error",
      errorClass: "green",
      error: serializeErrorEvent(event),
    });
  };

  const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
    reportErrorToBackground({
      context: "cs-global-unhandled-rejection",
      errorClass: "green",
      error: event.reason,
    });
  };

  window.addEventListener("error", handleError);
  window.addEventListener("unhandledrejection", handleUnhandledRejection);
  cleanups.push(() => {
    window.removeEventListener("error", handleError);
    window.removeEventListener("unhandledrejection", handleUnhandledRejection);
  });

  const cleanupCommandBridge = setupExtensionCommandContentBridge({
    runtime: chrome.runtime,
    onError: (error) =>
      reportErrorToBackground({
        context: "cs-command-bridge-origin-check",
        errorClass: "yellow",
        error,
      }),
  });

  cleanups.push(cleanupCommandBridge);

  const services = setupContentScriptServices({
    window,
    webExtAPIs: chrome,
    document,
    bgModules,
    runtimeConfig,
  });
  if (standby) services.keyboardShortcuts = standby.keyboardShortcuts;
  cleanups.push(() => services.siteLogics.cleanup());
  yield* tryAsync(() => services.siteLogics.initialize());
  yield* tryAsync(() => services.icons.initialize());
  const isTutorialPage = isMemexTutorialPage(window.location.href);

  if (isTutorialPage) {
    yield* startTutorialSession({ bgModules, logger });
  }

  const initialThemePreference = yield* loadStoredThemePreference({
    settings: bgModules({ signal }).settings,
    logger,
  });
  if (signal.aborted) return;
  const initialTheme = resolveUIThemePreference(initialThemePreference);

  globalLogic = new ContentScriptGlobalUILogic({
    services,
    bgModules,
    rpcTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    uiCapabilities: createAppUICapabilities(),
    initialInputs: {
      initialTheme,
      initialThemePreference,
      isTutorialDomain: isTutorialPage,
      unmountContentScript,
      takePageStatus: standby?.takePageStatus,
    },
  });
  cleanups.push(() => globalLogic.cleanup());
  const siteTools = createSiteTools({ bgModules, globalLogic, services });
  const socialInteractions = {
    bgModules,
    globalLogic,
    services,
    logger,
    isDisposed: () => signal.aborted,
    addCleanup: (cleanup: () => void | Promise<void>) => {
      cleanups.push(cleanup);
    },
  };
  yield* tryAsync(() => setupTwitterInteractions(socialInteractions));
  if (signal.aborted) return;
  services.tiktok?.attachEvents(globalLogic.events);
  services.facebook.attachEvents(globalLogic.events);
  services.youtubeShorts.attachEvents(globalLogic.events);
  yield* tryAsync(() => setupInstagramInteractions(socialInteractions));
  if (signal.aborted) return;
  services.xVideoSummary?.attachEvents(globalLogic.events, {
    getUserId: () => globalLogic.state.user?.id,
    getHighlightColor: () =>
      globalLogic.plugins.settings.state.settings?.highlightColors?.localConfig
        ?.defaultColor,
    cacheEntities: (entities) =>
      globalLogic.addContentEntitiesToCache(entities),
  });
  services.linkedin?.attachEvents(globalLogic.events);

  globalLogic.setDocumentTitle(document.title);
  const globalInitialization = yield* Effect.forkChild(
    tryAsync(() => globalLogic.initialize()),
    { startImmediately: true },
  );

  const inPageUiMount = createMount({
    hostElementId: "memex-in-page-ui-host",
    containerElementId: "memex-in-page-ui-container",
  });
  cleanups.push(inPageUiMount.remove);
  applyUIThemeToDocument(initialTheme, {
    target: inPageUiMount.shadow,
  });
  const cleanupScrollbarPreference = bindScrollbarPreference(
    globalLogic.plugins.settings,
    inPageUiMount.host,
  );

  cleanups.push(cleanupScrollbarPreference);

  const takeCurrentUi = () => {
    const ui = currentUi;
    currentUi = null;
    return ui;
  };
  cleanups.push(() => takeCurrentUi()?.dispose());

  const mountContext: ContentScriptUiMountContext = {
    events: globalLogic.events,
    globalLogic,
    bgModules,
    services,
    uiCapabilities: createAppUICapabilities(),
    mount: inPageUiMount,
    shadowRoot: inPageUiMount.shadow,
    standbyTrigger: standby?.trigger,
    onSidebarReady: standby && followUiReadiness(globalLogic, standby),
  };

  const mountUi = async () => {
    const previousUi = takeCurrentUi();
    if (previousUi) {
      await previousUi.dispose();
    }
    if (signal.aborted) return;

    const nextUi = await options.mountUi(mountContext);
    if (signal.aborted) {
      await nextUi.dispose();
      return;
    }
    currentUi = nextUi;
    currentUiVersion = nextUi.version ?? null;
    lastFailedUiVersion = null;
  };

  const reloadUi = async (reason: string) => {
    let outcome: {
      status: "ok" | "failed";
      version: string | null;
    } = {
      status: "ok",
      version: currentUiVersion,
    };

    reloadChain = reloadChain.then(async () => {
      if (signal.aborted) {
        return;
      }

      try {
        await mountUi();
        outcome = {
          status: "ok",
          version: currentUiVersion,
        };
      } catch (error) {
        logger.error("Content-script UI reload failed", {
          reason,
          error,
        });
        const failedVersion = currentUiVersion;

        lastFailedUiVersion = failedVersion ?? null;
        outcome = {
          status: "failed",
          version: failedVersion ?? null,
        };
        emitUiReloadError(error);
      }
    });

    await reloadChain;
    return outcome;
  };

  cleanups.push(addSideBySideStyles());

  globalLogic.attachShadowRoot(inPageUiMount.shadow);

  const mounted = yield* Effect.result(tryAsync(mountUi));
  if (Result.isFailure(mounted)) {
    if (!options.tolerateInitialUiMountFailure) {
      return yield* Effect.fail(mounted.failure);
    }
    emitUiReloadError(mounted.failure);
  }

  if (signal.aborted) return;
  void checkAndShowPermissionRequest(
    globalLogic,
    services.localStorage,
    () => signal.aborted,
  ).catch((error) => {
    logger.error("Failed to load permission request state", { error });
  });

  yield* Fiber.join(globalInitialization);
  if (signal.aborted) return;
  // Also after a failed load, so no action waits.
  standby?.handleUiReady(globalLogic.events);
  cleanups.push(() => siteTools.unmount());
  siteTools.mount();

  if (isReadAmazonPage()) {
    yield* tryAsync(() =>
      setupKindleImportInContentScript({
        globalLogic,
        runtimeConfig,
        webExtension: services.webExtension,
        kindleImport: bgModules.kindleImport,
        isDisposed: () => signal.aborted,
        addCleanup: (cleanup) => {
          cleanups.push(cleanup);
        },
      }),
    );
    if (signal.aborted) return;
  }

  if (options.setupHotReload != null) {
    const teardownHotReload = options.setupHotReload({
      reloadUi,
      handleReloadError: emitUiReloadError,
      getCurrentUiVersion: () => currentUiVersion,
      getFailedUiVersion: () => lastFailedUiVersion,
    });
    if (teardownHotReload) {
      cleanups.push(teardownHotReload);
    }
  }

  rpcTransport.on("settings", "event", (event: unknown) => {
    const settingsEvent = event as SettingsBackgroundEvent;
    if (settingsEvent.type === "uninstall") {
      unmountContentScript();
    }
  });

  window.history.pushState = ((...args: Parameters<History["pushState"]>) => {
    originalPushState(...args);
    handleLocationChange();
  }) as History["pushState"];
  window.history.replaceState = ((
    ...args: Parameters<History["replaceState"]>
  ) => {
    originalReplaceState(...args);
    handleLocationChange();
  }) as History["replaceState"];
  window.addEventListener("popstate", handleLocationChange);
  window.addEventListener("hashchange", handleLocationChange);

  cleanups.push(() => {
    window.history.pushState = originalPushState;
    window.history.replaceState = originalReplaceState;
    window.removeEventListener("popstate", handleLocationChange);
    window.removeEventListener("hashchange", handleLocationChange);
  });

  global["csServices"] = services;
  global["bgModules"] = bgModules;
  global["globalLogic"] = globalLogic;
  handleLocationChange();
}
