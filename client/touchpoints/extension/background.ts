import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
import type { OffscreenDocumentServiceInterface } from "@/features/offscreen-runtime/types";
import type { MemexBackendProfile } from "@/features/self-hosting/utils/profiles";
import { setupOffscreenRuntime } from "@/features/core/live/services/background/offscreen-runtime";
import { BackgroundContextType } from "@/features/core/live/background-worker/types";
import {
  followBackgroundAuthSession,
  initializeBackgroundModules,
} from "./background-auth-session";
import { hasAllowedApiConnectSources } from "./background-manifest-diagnostics";
import { setupOffscreenLatexRenderer } from "./offscreen-latex-background";
import {
  MEMEX_PROTOCOL_VERSION,
  createMemexClientRequestHeaders,
} from "@app/common/features/self-hosting/utils/contracts";
import { initializeExtensionBackendProfile } from "@/features/self-hosting/utils/extension/backend-profiles";
import { setupExtensionBackendProfileConfig } from "@/features/core/live/setup-extension-backend-profile-config";
import { setupExtensionBackendProfileBackground } from "@/features/core/live/setup-extension-backend-profiles";
import { holdBackendProfileWakeEvents } from "@/features/self-hosting/utils/extension/backend-profile-wake-events";
import { isConfiguredExternalOriginSync } from "@/features/self-hosting/utils/extension/configured-external-origins";
import { setupExtensionInstallAuthNavigation } from "@/features/onboarding/utils/extension-action-navigation";
import { setupExtensionSessionLinkNavigation } from "@/features/auth/utils/extension-session-link-navigation";
import { ExtensionSessionLinkNavigationService } from "@/features/auth/services/extension-session-link-navigation-service";
import { setServerUpdateErrorHandling } from "@/features/self-hosting/utils/extension/server-update";
import {
  setExtensionCommandBridgeErrorHandling,
  setupExtensionCommandBridgeOriginCheck,
} from "@/features/web-extension-api/utils/command-bridge";
import { FAILED_START } from "@/features/web-extension-api/utils/wake-event";
import { holdWakeEvents } from "@/features/core/live/background-worker/wake-events";
import { createWakeAccount } from "@/features/web-extension-api/utils/wake-event-checks";
import { holdRpcWakeEvents } from "@/features/core/live/background-worker/wake-rpc";
import { ExtensionAuthSessionStorage } from "@/features/auth/storage/extension-auth-session-storage";
import { readStoredAccount } from "@/features/auth/utils/read-stored-account";

const logger = new ConsoleLoggerService({ minLevel: "debug" });
const wakeAccount = createWakeAccount();
const wakeEvents = holdWakeEvents(chrome, wakeAccount);
const rpcWakeEvents = holdRpcWakeEvents({
  runtime: chrome.runtime,
  account: wakeAccount,
  failedStart: FAILED_START,
});
const backendProfileWakeEvents = holdBackendProfileWakeEvents(chrome);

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

const attempt = <A>(work: () => A) =>
  Effect.try({ try: work, catch: (error) => error });
const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/** Creates the services and modules, and answers the calls to them. */
function setupBackground({
  backendProfile,
  offscreenDocuments,
}: {
  backendProfile: MemexBackendProfile;
  offscreenDocuments: OffscreenDocumentServiceInterface;
}): BackgroundContextType {
  const db = getDatabaseClient();
  const errorHandling = new BackgroundSentryErrorHandlingService({ logger });
  const auth = getMemexAuthClient();
  auth.subscribe((session) => wakeAccount.update(session?.user.id ?? null));
  const { adminUpdate, onCompatibilityError } =
    setupExtensionBackendProfileBackground({
      profileId: backendProfile.id,
      logger,
      auth,
      webExtAPIs: chrome,
      wakeEvents: backendProfileWakeEvents,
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
    runtimeEvents: rpcWakeEvents.runtimeEvents,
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
  return {
    modules,
    storage,
    services,
    contentScriptRpcClient,
    optionsScriptRpcClient,
  };
}

/**
 * Needed for full protection against data eviction
 * see: https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies#storage-persistence
 */
function requestPersistentStorage({
  errorHandling,
}: Pick<
  BackgroundContextType["services"],
  "errorHandling"
>): Effect.Effect<void> {
  return call(async () => navigator.storage?.persist?.()).pipe(
    Effect.map((persistent) => {
      if (persistent !== false) return;
      errorHandling.captureMessage("Storage persistence failed", {
        context: "ext-setup",
      });
    }),
    Effect.catch((error) =>
      Effect.sync(() =>
        errorHandling.captureError(error, {
          context: "ext-setup",
          errorClass: "green",
        }),
      ),
    ),
  );
}

function exposeBackgroundGlobals(context: BackgroundContextType): void {
  const {
    modules,
    storage,
    services,
    contentScriptRpcClient,
    optionsScriptRpcClient,
  } = context;
  const global = globalThis as typeof globalThis & Record<string, unknown>;
  global["modules"] = modules;
  global["bgModules"] = modules;
  global["storage"] = storage;
  global["db"] = getDatabaseClient();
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
}

/** Runs up to the profile read in the first turn of the service worker. */
const startBackground: Effect.Effect<void> = Effect.gen(function* () {
  void extensionStaticSyncToken;
  logRuntimeManifestDiagnostics();
  const offscreenDocuments = yield* attempt(() =>
    setupOffscreenRuntime({
      browser: chrome,
      registerLatexListener: setupOffscreenLatexRenderer,
    }),
  );
  const backendProfile = yield* call(() =>
    initializeExtensionBackendProfile({ persistDefault: true }),
  );
  // Before the services exist, nothing can change the account.
  wakeAccount.update(
    yield* readStoredAccount({
      storage: new ExtensionAuthSessionStorage({
        getStorageArea: () => chrome.storage.local,
      }),
      storageKey: backendProfile.authStorageKey,
    }),
  );
  const context = yield* attempt(() =>
    setupBackground({ backendProfile, offscreenDocuments }),
  );
  const { modules, services } = context;
  yield* call(() => modules.errorHandling.initialize());
  // The start does not wait for the answer of the browser.
  yield* Effect.forkDetach(requestPersistentStorage(services), {
    startImmediately: true,
  });
  yield* attempt(() => {
    setupGlobalBackgroundListeners(context);
    exposeBackgroundGlobals(context);
  });
  yield* call(() => modules.auth.initialize());
  yield* initializeBackgroundModules({
    context,
    names: ["onboarding", "pageInteractions", "kindleImport", "substackImport"],
  });
}).pipe(
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      logger.error("Failed to initialize background script", {
        error: Cause.squash(cause),
      });
    }),
  ),
  // Also a single module can fail to start. Its messages still get an answer.
  Effect.ensuring(
    Effect.sync(() => {
      backendProfileWakeEvents.failStart();
      rpcWakeEvents.failStart();
      wakeEvents.failStart();
    }),
  ),
);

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

  followBackgroundAuthSession(context);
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
void runBoundaryEffect(startBackground);
