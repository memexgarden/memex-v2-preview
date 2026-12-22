import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { createRpcClient } from "@/features/web-extension-rpc";
import {
  isFatalRpcRuntimeChannelError,
  WebExtensionRpcTransport,
} from "@/features/web-extension-rpc/transports/web-extension";
import { setupContentScriptServices } from "@/services/content-script";
import { createMount } from "@/features/in-page-ui/shadow-dom-mount";
import type { SettingsBackgroundEvent } from "@/features/settings/logic/types";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-logic";
import { createGlobalUIPluginFactories } from "@/features/global-ui-state/ui/global-ui-plugin-factories";
import {
  isMemexTutorialPage,
  isMemexUrl,
  isViewerProxyUrl,
} from "@/utils/memex-url-utils";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import {
  applyUIThemeToDocument,
  DEFAULT_UI_THEME_PREFERENCE,
  resolveUIThemePreference,
} from "@/utils/ui-theme-bootstrap";
import { createAppRuntimeConfig } from "@/services/shared/runtime-config";
import { initializeExtensionBackendProfile } from "@/features/self-hosting/extension/backend-profiles";
import { setupExtensionBackendProfileConfig } from "@/features/app-runtime/setup-extension-backend-profiles";
import { isConfiguredExternalOriginSync } from "@/features/self-hosting/extension/configured-external-origins";
import { installBlockedUrlRecovery } from "./content-script-blocked-url-recovery";
import {
  isReadAmazonPage,
  setupKindleImportInContentScript,
} from "./content-script-kindle-import";
import {
  formatRpcErrorContext,
  serializeErrorEvent,
} from "./content-script-error-reports";
import { highlightPassages } from "./content-script-highlight-passages";
import { mountMemexPageBridges } from "./content-script-page-bridges";
import { checkAndShowPermissionRequest } from "./content-script-permission-request";
import { addSideBySideStyles } from "./content-script-side-by-side-styles";
import {
  setupInstagramInteractions,
  setupTwitterInteractions,
} from "./content-script-social-interactions";
import { startTutorialSession } from "./content-script-tutorial-session";
import type {
  ContentScriptMainOptions,
  ContentScriptUiMountContext,
  MountedInPageUi,
} from "./content-script-ui-types";
import { isDefaultBlockedContentScriptUrl } from "./content-script-url-policy";
import { createAppUICapabilities } from "@/ui-scripts/app-ui-capabilities";
import { setupSelfHostedPairingContentBridge } from "@/features/self-hosting/extension/pairing-content-bridge";
import { setupExtensionCommandContentBridge } from "@/features/web-extension-api/content-script/command-bridge";
import {
  extractVideoMetadata,
  findCurrentTweetVideoElement,
  getVideoTranscriptionLookupKeys,
} from "@/features/media-transcription/utils/video-metadata";
import { ContentPageSiteToolsLogic } from "@/features/webmcp/content-script";
import { bindScrollbarPreference } from "@/features/ui-scrollbars/preference";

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
  const startup = runContentScriptMain(options);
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
    delete global["__memex_content_script_main_in_flight"];
  }
}

async function runContentScriptMain(options: ContentScriptMainOptions) {
  await initializeExtensionBackendProfile();
  const runtimeConfig = createAppRuntimeConfig();
  // oxlint-disable-next-line typescript/no-explicit-any
  const global = globalThis as any;
  delete global["__memex_content_script_startup_error"];
  if (global["__memex_content_script_running"]) {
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
              return main(options);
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

  if (isMemexUrl(window.location.href)) {
    if (!document.getElementById("memex-installed")) {
      const element = document.createElement("div");
      element.id = "memex-installed";
      element.style.display = "none";
      document.body?.appendChild(element);
    }
  }

  const isTopFrame = (() => {
    try {
      return window.top === window.self;
    } catch {
      return false;
    }
  })();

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
  let isDisposed = false;
  let reloadChain = Promise.resolve();
  let previousObservedUrl = window.location.href;
  const originalPushState = window.history.pushState.bind(window.history);
  const originalReplaceState = window.history.replaceState.bind(window.history);

  const cleanups: (() => void | Promise<void>)[] = [];
  let reportStartupError: ((error: unknown) => void) | undefined;
  const unmountContentScript = (startupError?: unknown) => {
    if (isDisposed) {
      return;
    }
    isDisposed = true;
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

  const handleRpcTransportError = (
    error: unknown,
    {
      moduleName,
      methodName,
      event,
    }: {
      moduleName: string;
      methodName?: string;
      event?: string;
    },
  ) => {
    if (!isFatalRpcRuntimeChannelError(error)) {
      reportErrorToBackground({
        context: formatRpcErrorContext({
          prefix: "cs-rpc-failure:",
          moduleName,
          methodName,
          event,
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

  const rpcTransport = new WebExtensionRpcTransport({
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
  cleanups.push(() => services.siteLogics.cleanup());
  await services.siteLogics.initialize();
  await services.icons.initialize();
  if (isDisposed) return;
  const isTutorialPage = isMemexTutorialPage(window.location.href);

  if (isTutorialPage) {
    await startTutorialSession({ bgModules, logger });
  }

  let initialThemePreference = DEFAULT_UI_THEME_PREFERENCE;
  try {
    const storedTheme = await bgModules.settings.getLocalSetting("ui-theme");

    if (
      storedTheme === "light" ||
      storedTheme === "dark" ||
      storedTheme === "system"
    ) {
      initialThemePreference = storedTheme;
    }
  } catch (error) {
    logger.error("Failed to load initial theme", { error });
  }
  if (isDisposed) return;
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
      unmountContentScript: () => {
        if (typeof global["__memex_cleanup"] === "function") {
          global["__memex_cleanup"]();
        }
      },
    },
  });
  cleanups.push(() => globalLogic.cleanup());
  const siteTools = new ContentPageSiteToolsLogic({
    document,
    registration: services.webMcpToolRegistration,
    window,
    services,
    bgModules,
    videoMetadata: {
      extractVideoMetadata,
      findCurrentTweetVideoElement,
      getVideoTranscriptionLookupKeys,
    },
    highlightPassages: (params) =>
      highlightPassages({
        ...params,
        addHighlight: (range) =>
          globalLogic.plugins.highlightAnchoring.addHighlight(
            range,
            true,
            params.color,
          ),
        globalLogic,
      }),
  });
  const socialInteractions = {
    bgModules,
    globalLogic,
    services,
    logger,
    isDisposed: () => isDisposed,
    addCleanup: (cleanup: () => void | Promise<void>) => {
      cleanups.push(cleanup);
    },
  };
  await setupTwitterInteractions(socialInteractions);
  if (isDisposed) return;
  services.tiktok?.attachEvents(globalLogic.events);
  services.facebook.attachEvents(globalLogic.events);
  services.youtubeShorts.attachEvents(globalLogic.events);
  await setupInstagramInteractions(socialInteractions);
  if (isDisposed) return;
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
  const globalInitialization = globalLogic.initialize().then(
    () => ({ status: "success" as const }),
    (error: unknown) => ({ status: "error" as const, error }),
  );

  const inPageUiMount = createMount({
    hostElementId: "memex-in-page-ui-host",
    containerElementId: "memex-in-page-ui-container",
  });
  cleanups.push(() => inPageUiMount.host.remove());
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
  };

  const mountUi = async () => {
    const previousUi = takeCurrentUi();
    if (previousUi) {
      await previousUi.dispose();
    }
    if (isDisposed) return;

    const nextUi = await options.mountUi(mountContext);
    if (isDisposed) {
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
      if (isDisposed) {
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

  try {
    await mountUi();
  } catch (error) {
    if (!options.tolerateInitialUiMountFailure) {
      throw error;
    }

    emitUiReloadError(error);
  }

  if (isDisposed) return;
  void checkAndShowPermissionRequest(
    globalLogic,
    services.localStorage,
    () => isDisposed,
  ).catch((error) => {
    logger.error("Failed to load permission request state", { error });
  });

  const globalInitializationResult = await globalInitialization;
  if (isDisposed) return;
  if (globalInitializationResult.status === "error") {
    throw globalInitializationResult.error;
  }
  cleanups.push(() => siteTools.unmount());
  siteTools.mount();

  if (isReadAmazonPage()) {
    await setupKindleImportInContentScript({
      globalLogic,
      runtimeConfig,
      webExtension: services.webExtension,
      kindleImport: bgModules.kindleImport,
      isDisposed: () => isDisposed,
      addCleanup: (cleanup) => {
        cleanups.push(cleanup);
      },
    });
    if (isDisposed) return;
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
