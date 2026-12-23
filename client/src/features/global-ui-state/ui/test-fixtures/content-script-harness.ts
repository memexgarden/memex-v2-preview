import { onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { UserDoc } from "@app/common/features/users/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptEvent } from "@/features/core/live/content-script/events";
import { TestContentExtractionService } from "@/features/content-extraction/services/test-service";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { buildTestUser, type GlobalUIHarnessRemote } from "./global-ui-harness";

type RemoteFunction = (...args: never[]) => unknown;
type RemoteModule = Record<string, RemoteFunction>;

/**
 * The background modules that a test serves. A call to a function that a
 * test does not give rejects, so each test shows the calls its workflow makes.
 * The names come from the background interfaces, so a wrong module or
 * function name fails the type check.
 */
export type ContentScriptHarnessRemote = GlobalUIHarnessRemote;
type RemoteModules = Record<string, RemoteModule>;

const BACKGROUND_MODULE_NAMES = [
  "pageInteractions",
  "chatgptComposer",
  "youtubeTranscripts",
  "auth",
  "settings",
  "onboarding",
  "twitter",
  "search",
  "promptTemplates",
  "imageSupport",
  "favicons",
  "entitlements",
  "errorHandling",
  "tagPicker",
  "mediaTranscription",
  "permissions",
  "tutorial",
  "webExtension",
  "userProfile",
  "libraryResources",
  "kindleImport",
  "substackImport",
  "aiExecutions",
  "aiChat",
  "dashboard",
  "instagram",
  "searchPersistence",
  "searchPerformance",
  "globalUI",
  "kindleClippingsTool",
] as const;

const SOURCE_URL_META_NAME = "memex-source-url";

/** Points the page URL that the Logic reads to `url`. */
export function setCurrentPageUrl(url: string | null): void {
  document
    .querySelectorAll(`meta[name="${SOURCE_URL_META_NAME}"]`)
    .forEach((meta) => meta.remove());
  if (url == null) return;
  const meta = document.createElement("meta");
  meta.name = SOURCE_URL_META_NAME;
  meta.content = url;
  document.head.append(meta);
}

export function buildTestEntitlements(): UsageEntitlement {
  return {
    createdAt: 1,
    updatedAt: 1,
    status: "active",
    usageBalancePaygMicros: 100_000_000,
  };
}

type RecordedCall = { module: string; name: string; args: unknown[] };

/** Records each call of each function in `remote`, then runs it. */
function recordCalls(
  remote: RemoteModules,
  calls: RecordedCall[],
): RemoteModules {
  return Object.fromEntries(
    Object.entries(remote).map(([module, functions]) => [
      module,
      Object.fromEntries(
        Object.entries(functions).map(([name, fn]) => [
          name,
          (...args: never[]) => {
            calls.push({ module, name, args });
            return fn(...args);
          },
        ]),
      ),
    ]),
  );
}

/**
 * A ContentScriptGlobalUILogic with a signed-in user, set up through its
 * public API: `initialize()` loads the page that `url` names.
 */
export async function setupContentScriptLogicTest(options: {
  url: string;
  remote?: ContentScriptHarnessRemote;
  user?: UserDoc;
  initialize?: boolean;
  /** Runs the Logic as the mobile page helper's sidebar view. */
  pageHelperMode?: boolean;
}) {
  const user =
    options.user ??
    buildTestUser({
      entitlements: buildTestEntitlements(),
    } as Partial<UserDoc>);
  setCurrentPageUrl(options.url);
  const calls: RecordedCall[] = [];
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const defaults: ContentScriptHarnessRemote = {
    auth: {
      readCachedCurrentUserForBoot: async () => user,
      hydrateCurrentUserBootBundle: async () => null,
      hydrateCurrentUserProfile: async () => user,
    },
    globalUI: {
      getAskAiDebugPreference: async () => false,
    },
    libraryResources: {
      listResources: async () => ({
        views: [],
        tags: [],
        tagFolders: [],
        tagsIncluded: true,
      }),
    },
    pageInteractions: {
      setBadgeText: async () => undefined,
      getAutoTaggingRules: async () => [],
      getReferencesForContentId: async () => ({
        contentEntities: [],
        tagEntities: [],
      }),
    },
  };
  const merged = { ...defaults } as RemoteModules;
  // A function that a test gives replaces the default of the same name.
  for (const [module, functions] of Object.entries(
    (options.remote ?? {}) as RemoteModules,
  )) {
    merged[module] = { ...merged[module], ...functions };
  }
  const remote = recordCalls(merged, calls);
  const moduleNames = new Set([
    "errorHandling",
    "onboarding",
    ...BACKGROUND_MODULE_NAMES,
    ...Object.keys(remote),
  ]);
  const rpcTransport = new DirectRpcTransport();
  const disposeRpcServer = createRpcServer(
    rpcTransport,
    Object.fromEntries(
      [...moduleNames].map((name) => [
        name,
        {
          events:
            name === "errorHandling"
              ? errorHandlingEvents
              : new EventEmitter<unknown>(),
          remoteInterface: remote[name] ?? {},
        },
      ]),
    ),
  );
  const bgModules: BackgroundModuleRemoteInterfaces =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const runtimeConfig = createAppRuntimeConfig();
  const logger = new MemoryLoggerService();
  const webExtAPIs = setupMockChrome({
    tabId: 1,
    baseUrl: runtimeConfig.publicOrigin,
  });
  Object.assign(webExtAPIs.runtime, {
    id: webExtAPIs.runtime.id || "memex-test-extension",
  });
  const baseServices = setupContentScriptTestServices({
    webExtAPIs,
    window,
    document,
    runtimeConfig,
    bgModules,
  });
  const contentExtraction = new TestContentExtractionService();
  const services = {
    ...baseServices,
    contentExtraction,
    webExtension: new WebExtensionService({ runtime: webExtAPIs.runtime }),
    logger,
  };
  const unmountCalls: string[] = [];
  // Both servers register an auth module. Keep their RPC routes separate.
  const logicRpcTransport = new DirectRpcTransport();
  const logic = new ContentScriptGlobalUILogic({
    services,
    bgModules,
    rpcTransport: logicRpcTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    ...(options.pageHelperMode ? { pageHelperMode: true } : {}),
    initialInputs: {
      unmountContentScript: () => {
        unmountCalls.push("unmount");
      },
      disableSystemThemeDetection: true,
      skipStoredThemePreferenceRead: true,
    },
  });
  const events: ContentScriptEvent[] = [];
  logic.events.listen((event) => {
    events.push(event);
  });
  onTestFinished(async () => {
    await logic.cleanup();
    disposeRpcServer();
    rpcTransport.destroy();
    logicRpcTransport.destroy();
    setCurrentPageUrl(null);
  });
  if (options.initialize !== false) {
    await logic.initialize();
  }
  return {
    logic,
    user,
    calls,
    events,
    capturedErrors,
    services,
    contentExtraction,
    unmountCalls,
    callsTo: (module: string, name: string) =>
      calls
        .filter((call) => call.module === module && call.name === name)
        .map((call) => call.args[0]),
    eventsOfType: <T extends ContentScriptEvent["type"]>(type: T) =>
      events.filter(
        (event): event is Extract<ContentScriptEvent, { type: T }> =>
          event.type === type,
      ),
  };
}
