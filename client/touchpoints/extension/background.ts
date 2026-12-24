import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { extensionStaticSyncToken } from "./generated-static-sync-token";
import { setupStorage } from "@/features/core/live/storage";
import {
  getMemexAuthClient,
  createExtensionPairingAuthClient,
  getDatabaseClient,
  getApiUrl,
  getFunctionsUrl,
  getPublishableKey,
} from "@/features/core/live/setup/database-client";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import { setupBackgroundServices } from "@/features/core/live/services/background";
import { BackgroundSentryErrorHandlingService } from "@/features/error-handling/services/background-sentry-error-handling-service";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import {
  createRpcServer,
  createRpcClient,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundModules } from "@/features/core/live/background-worker/modules";
import { setupOffscreenRuntime } from "@/features/core/live/services/background/offscreen-runtime";
import { BackgroundContextType } from "@/features/core/live/background-worker/types";
import { hasAllowedApiConnectSources } from "./background-manifest-diagnostics";
import { setupOffscreenLatexRenderer } from "./offscreen-latex-background";
import {
  MEMEX_PROTOCOL_VERSION,
  createMemexClientRequestHeaders,
} from "@app/common/features/self-hosting/utils/contracts";
import { initializeExtensionBackendProfile } from "@/features/self-hosting/utils/extension/backend-profiles";
import {
  setupExtensionBackendProfileBackground,
  setupExtensionBackendProfileConfig,
} from "@/features/core/live/setup-extension-backend-profiles";
import { isConfiguredExternalOriginSync } from "@/features/self-hosting/utils/extension/configured-external-origins";
import { setupExtensionInstallAuthNavigation } from "@/features/onboarding/utils/extension-action-navigation";
import { setupExtensionSessionLinkNavigation } from "@/features/auth/utils/extension-session-link-navigation";
import { ExtensionSessionLinkNavigationService } from "@/features/auth/services/extension-session-link-navigation-service";
import { setServerUpdateErrorHandling } from "@/features/self-hosting/utils/extension/server-update";
import {
  setExtensionCommandBridgeErrorHandling,
  setupExtensionCommandBridgeOriginCheck,
} from "@/features/web-extension-api/utils/command-bridge";
import { holdWakeEvents } from "@/features/web-extension-api/utils/wake-event";

const logger = new ConsoleLoggerService({ minLevel: "debug" });
const wakeEvents = holdWakeEvents(chrome);

function formatRpcErrorContext(params: {
  prefix: string;
  moduleName: unknown;
  methodName?: unknown;
  event?: unknown;
}): string {
  const segments = [String(params.prefix), String(params.moduleName)];

  if (params.methodName != null) {
    segments.push(`.${String(params.methodName)}`);
  }
  if (params.event != null) {
    segments.push(`:${String(params.event)}`);
  }

  return segments.join("");
}

function logRuntimeManifestDiagnostics() {
  try {
    const manifest = chrome.runtime.getManifest();
    const csp =
      manifest.content_security_policy?.extension_pages?.toString() ?? "";

    if (!hasAllowedApiConnectSources(csp)) {
      logger.error("Memex endpoints missing from extension CSP", {
        extensionId: chrome.runtime.id,
        version: manifest.version,
        csp,
      });
    }
  } catch (error) {
    logger.error("Failed to log manifest diagnostics", { error });
  }
}

async function main() {
  try {
    void extensionStaticSyncToken;
    logRuntimeManifestDiagnostics();
    const offscreenDocuments = setupOffscreenRuntime({
      browser: chrome,
      registerLatexListener: setupOffscreenLatexRenderer,
    });

    const backendProfile = await initializeExtensionBackendProfile({
      persistDefault: true,
    });
    const db = getDatabaseClient();
    const errorHandling = new BackgroundSentryErrorHandlingService({ logger });
    const auth = getMemexAuthClient();
    const { adminUpdate, onCompatibilityError } =
      setupExtensionBackendProfileBackground({
        logger,
        auth,
        webExtAPIs: chrome,
        errorHandling,
        getPairingAuth: (profile) =>
          profile.id === backendProfile.id
            ? auth
            : createExtensionPairingAuthClient({
                publicOrigin: profile.discovery.publicOrigin,
                publishableKey: profile.discovery.publishableKey,
                storageKey: profile.authStorageKey,
                reportError: (error, context) =>
                  errorHandling.captureError(error, {
                    context,
                    errorClass: "yellow",
                  }),
              }),
      });
    const rpcTransport = new WebExtensionRpcTransport({
      onError: (error, { moduleName, methodName, event }) => {
        services.errorHandling.captureError(error, {
          context: formatRpcErrorContext({
            prefix: "rpc-failure:",
            moduleName,
            methodName,
            event,
          }),
          errorClass: "red",
        });
      },
    });

    const contentScriptRpcClient =
      createRpcClient<ContentScriptRemoteInterface>(rpcTransport);
    const optionsScriptRpcClient =
      createRpcClient<OptionsScriptRemoteInterface>(rpcTransport);

    const services = setupBackgroundServices({
      errorHandling,
      db,
      getApiUrl,
      getFunctionsUrl,
      getPublishableKey,
      getFunctionRequestHeaders: () =>
        createMemexClientRequestHeaders({
          clientType: "extension",
          clientVersion: chrome.runtime.getManifest().version,
          protocolMin: MEMEX_PROTOCOL_VERSION,
          protocolMax: MEMEX_PROTOCOL_VERSION,
          instanceId: backendProfile.discovery.instanceId,
        }),
      adminUpdate,
      onCompatibilityError,
      webExtAPIs: chrome,
      contentScriptRpcClient,
      optionsScriptRpcClient,
    });
    setServerUpdateErrorHandling(services.errorHandling);
    setExtensionCommandBridgeErrorHandling(services.errorHandling);
    const storage = setupStorage({
      database: createDatabaseService(db),
    });

    const modules = setupBackgroundModules({
      webExtAPIs: chrome,
      wakeEvents,
      offscreenDocuments,
      services,
      storage,
      contentScriptRpcClient,
      optionsScriptRpcClient,
    });

    createRpcServer(rpcTransport, modules);
    await modules.errorHandling.initialize();

    // Needed for full protection against data eviction
    // see: https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies#storage-persistence
    navigator.storage?.persist?.().then((persistent) => {
      if (persistent) {
        return;
      }
      services.errorHandling.captureMessage("Storage persistence failed", {
        context: "ext-setup",
      });
    });

    const context: BackgroundContextType = {
      modules,
      storage,
      services,
      contentScriptRpcClient,
      optionsScriptRpcClient,
    };

    setupGlobalBackgroundListeners(context);

    const global = globalThis as typeof globalThis & Record<string, unknown>;
    global["modules"] = modules;
    global["bgModules"] = modules;
    global["storage"] = storage;
    global["db"] = db;
    global["bgServices"] = services;
    global["contentScriptRpcClient"] = contentScriptRpcClient;
    global["optionsScriptRpcClient"] = optionsScriptRpcClient;
    global["simulateUpdate"] = (
      version?: string,
      reason?: "update" | "updateAnnouncement",
    ) =>
      modules.onboarding.simulateUpdate({
        newVersion: version ?? "4.0.999-test",
        reason: reason ?? "update",
      });
    global["signOutMemex"] = () => services.auth.signOut();

    await modules.auth.initialize();
    await initializeBackgroundModules({
      context,
      names: [
        "onboarding",
        "pageInteractions",
        "kindleImport",
        "substackImport",
      ],
    });
  } catch (error) {
    logger.error("Failed to initialize background script", { error });
  }
}

function setupGlobalBackgroundListeners(context: BackgroundContextType): void {
  if (import.meta.env.VITE_IS_LOCAL_EXTENSION_BUILD) {
    context.modules.onboarding.setupEasyExtReload();
  }

  self.addEventListener("error", (event) => {
    context.services.errorHandling.captureError(event.error, {
      context: "background-global-error",
      errorClass: "green",
    });
  });

  self.addEventListener("unhandledrejection", (event) => {
    context.services.errorHandling.captureError(event.reason, {
      context: "background-global-unhandled-rejection",
      errorClass: "green",
    });
  });

  context.services.auth.onAuthStateChanged(async (authUser) => {
    if (authUser) {
      await initializeModules(context, authUser.uid);
      const user = await context.modules.auth.getCurrentUser();
      context.services.errorHandling.setUser(user);
    } else {
      context.services.errorHandling.setUser(null);
    }
  });
}

async function initializeBackgroundModules(params: {
  context: BackgroundContextType;
  names?: readonly string[];
}): Promise<void> {
  const { context, names } = params;
  const selectedModules = Object.entries(context.modules).filter(([name]) =>
    names ? names.includes(name) : name !== "auth",
  );
  const results = await Promise.allSettled(
    selectedModules.map(async ([, module]) => module.initialize()),
  );
  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") {
      const [name] = selectedModules[index];
      context.services.errorHandling.captureError(result.reason, {
        context: `background:initialize:${name}`,
        errorClass: "red",
      });
    }
  }
}

let lastInitializedUid: string | null = null;
async function initializeModules(
  context: BackgroundContextType,
  uid: string,
): Promise<void> {
  if (lastInitializedUid === uid) {
    return;
  }
  await context.modules.auth.initialize();
  if (lastInitializedUid === uid) {
    return;
  }
  lastInitializedUid = uid;

  await initializeBackgroundModules({ context });
  void context.modules.kindleImport.refreshForCurrentUser();
  void context.modules.pageInteractions.refreshForCurrentUser();
}

setupExtensionBackendProfileConfig();
setupExtensionSessionLinkNavigation(
  new ExtensionSessionLinkNavigationService({
    navigation: chrome.webNavigation,
  }),
);
setupExtensionCommandBridgeOriginCheck({
  runtime: chrome.runtime,
  isConfiguredExternalOriginSync,
  loadOriginCheck: () =>
    import("@/features/self-hosting/utils/extension/backend-profiles"),
});
setupExtensionInstallAuthNavigation({ webExtAPIs: chrome, logger });
main();
