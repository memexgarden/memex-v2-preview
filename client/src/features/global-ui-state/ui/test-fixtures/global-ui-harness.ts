import { onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type {
  AnnotationEntity,
  PageEntity,
} from "@app/common/features/page-interactions/types";
import {
  SETTINGS_CONFIG,
  type UserDoc,
  type UserSettings,
} from "@app/common/features/users/types";
import type {
  BackgroundModuleRemoteInterfaces,
  CoreBackgroundModules,
} from "@/features/core/live/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { RpcTransport } from "@/features/web-extension-rpc/types";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";

class TestGlobalUILogic extends OptionsScriptGlobalUILogic {
  /** Runs the global state load of the Logic when it initializes. */
  runInitialLoad = false;

  protected async onInitialize(): Promise<void> {
    if (this.runInitialLoad) await super.onInitialize();
  }
}

type RemoteFunction = (...args: never[]) => unknown;
type RemoteModule = Record<string, RemoteFunction>;

/**
 * The background modules that a test serves. Each test gives only the remote
 * functions that the tested workflow calls; a call to another one rejects.
 * The names come from the background interfaces, so a wrong module or
 * function name fails the type check.
 */
export type GlobalUIHarnessRemote = {
  [Module in KnownKeys<BackgroundModuleRemoteInterfaces>]?: {
    [
      Function in KnownKeys<BackgroundModuleRemoteInterfaces[Module]>
    ]?: RemoteFunction;
  };
};

/** The named keys of `T`, without the keys of its index signature. */
type KnownKeys<T> = keyof {
  [Key in keyof T as string extends Key ? never : Key]: T[Key];
};

type GlobalUIHarnessInputs = ConstructorParameters<
  typeof TestGlobalUILogic
>[0]["initialInputs"];

type GlobalUIHarnessOptions = {
  modules?: CoreBackgroundModules;
  /** Carries the calls to the modules, for example as an extension does. */
  rpcTransport?: RpcTransport;
  remote?: GlobalUIHarnessRemote;
  remoteEvents?: Record<string, EventEmitter<unknown>>;
  initialUser?: UserDoc;
  /** Extra Logic inputs, for example `deferBootBundleUntilSearchSettled`. */
  initialInputs?: Partial<GlobalUIHarnessInputs>;
  /** Runs the Logic as the mobile page helper's sidebar view. */
  pageHelperMode?: boolean;
  /** Runs the global state load when the Logic initializes. */
  runInitialLoad?: boolean;
  /** Closes the demo library when the Logic cleans up. */
  disposeDemoContext?: () => Promise<void>;
};

export async function setupGlobalUILogicTest(options?: GlobalUIHarnessOptions) {
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const remote: Record<string, RemoteModule | undefined> =
    options?.remote ?? {};
  const remoteEvents = options?.remoteEvents ?? {};
  const moduleNames = new Set([
    "errorHandling",
    "onboarding",
    ...Object.keys(remote),
    ...Object.keys(remoteEvents),
  ]);
  const rpcTransport = options?.rpcTransport ?? new DirectRpcTransport();
  const disposeRpcServer = createRpcServer(
    rpcTransport,
    options?.modules ??
      Object.fromEntries(
        [...moduleNames].map((name) => [
          name,
          {
            events:
              name === "errorHandling"
                ? errorHandlingEvents
                : (remoteEvents[name] ?? new EventEmitter<unknown>()),
            remoteInterface: remote[name] ?? {},
          },
        ]),
      ),
  );
  const stopCapture = options?.modules?.errorHandling.events.listen((event) => {
    capturedErrors.push(event);
  });
  const bgModules: BackgroundModuleRemoteInterfaces =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const runtimeConfig = createAppRuntimeConfig();
  const logger = new MemoryLoggerService();
  const webExtAPIs = setupMockChrome({
    tabId: 1,
    baseUrl: runtimeConfig.publicOrigin,
  });
  // The Logic treats a runtime without an id as an invalidated extension.
  Object.assign(webExtAPIs.runtime, {
    id: webExtAPIs.runtime.id || "memex-test-extension",
  });
  const webExtension = new WebExtensionService({ runtime: webExtAPIs.runtime });
  const services = {
    ...setupContentScriptTestServices({
      webExtAPIs,
      window,
      document,
      runtimeConfig,
      bgModules,
    }),
    webExtension,
    logger,
  };
  // The Logic serves its own remote interface on a separate transport, so
  // its modules do not replace the background modules of the test.
  const logicRpcTransport = new DirectRpcTransport();
  const globalLogic = new TestGlobalUILogic({
    services,
    bgModules,
    rpcTransport: logicRpcTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    ...(options?.pageHelperMode ? { pageHelperMode: true } : {}),
    disposeDemoContext: options?.disposeDemoContext,
    initialInputs: {
      closeTab: () => {},
      disableSystemThemeDetection: true,
      skipStoredThemePreferenceRead: true,
      ...options?.initialInputs,
    },
  });
  if (options?.initialUser) {
    globalLogic.acceptAuthenticatedUser(options.initialUser);
  }
  globalLogic.runInitialLoad = options?.runInitialLoad ?? false;
  await globalLogic.initialize();

  onTestFinished(async () => {
    await globalLogic.cleanup();
    stopCapture?.();
    disposeRpcServer();
    rpcTransport.destroy();
    logicRpcTransport.destroy();
  });

  return {
    globalLogic,
    capturedErrors,
    logger,
    services,
    bgModules,
    logicRpcTransport,
  };
}

export function buildTestUser(overrides: Partial<UserDoc> = {}): UserDoc {
  return {
    id: "user-1",
    created_at: 0,
    updated_at: 0,
    email: "reader@example.com",
    name: "Reader",
    picture: null,
    featurebaseJwtToken: "",
    settings: structuredClone(SETTINGS_CONFIG) as UserSettings,
    ...overrides,
  };
}

export function buildPageEntity(
  id: string,
  overrides: Partial<PageEntity> = {},
): PageEntity {
  const url = `https://en.wikipedia.org/wiki/${id}`;
  return {
    id,
    type: "web",
    title: `Article ${id}`,
    url,
    normalized_url: `en.wikipedia.org/wiki/${id}`,
    created_at: 1,
    updated_at: 1,
    ...overrides,
  };
}

export function buildAnnotationEntity(
  id: string,
  text: string,
  overrides: Partial<AnnotationEntity> = {},
): AnnotationEntity {
  return {
    id,
    type: "annotation",
    text,
    content: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    },
    created_at: 1,
    updated_at: 1,
    ...overrides,
  };
}

type BackgroundEmitters = {
  auth: EventEmitter<unknown>;
  pageInteractions: EventEmitter<unknown>;
  imageSupport: EventEmitter<unknown>;
  aiExecutions: EventEmitter<unknown>;
};

/**
 * A global UI Logic after its global state load, so its background
 * listeners run. The test gives the background events through `emitters`.
 */
export async function setupLoadedGlobalUILogicTest(options?: {
  remote?: GlobalUIHarnessRemote;
  user?: UserDoc;
  initialInputs?: GlobalUIHarnessOptions["initialInputs"];
  disposeDemoContext?: GlobalUIHarnessOptions["disposeDemoContext"];
}) {
  const user = options?.user ?? buildTestUser();
  const emitters: BackgroundEmitters = {
    auth: new EventEmitter<unknown>(),
    pageInteractions: new EventEmitter<unknown>(),
    imageSupport: new EventEmitter<unknown>(),
    aiExecutions: new EventEmitter<unknown>(),
  };
  const remote: GlobalUIHarnessRemote = {
    ...options?.remote,
    auth: {
      readCachedCurrentUserForBoot: async () => user,
      hydrateCurrentUserBootBundle: async () => null,
      hydrateCurrentUserProfile: async () => user,
      ...options?.remote?.auth,
    },
    globalUI: {
      getAskAiDebugPreference: async () => false,
      ...options?.remote?.globalUI,
    },
    libraryResources: {
      listResources: async () => ({
        views: [],
        tags: [],
        tagFolders: [],
        tagsIncluded: true,
      }),
      ...options?.remote?.libraryResources,
    },
    pageInteractions: {
      subscribeToContentChanges: async () => undefined,
      unsubscribeFromContentChanges: async () => undefined,
      ...options?.remote?.pageInteractions,
    },
  };
  // The global state load listens to these modules too.
  const otherEmitters = Object.fromEntries(
    ["settings", "tagPicker", "userProfile", "entitlements", "globalUI"].map(
      (name) => [name, new EventEmitter<unknown>()],
    ),
  );
  const harness = await setupGlobalUILogicTest({
    remote,
    remoteEvents: { ...otherEmitters, ...emitters },
    initialInputs: options?.initialInputs,
    disposeDemoContext: options?.disposeDemoContext,
  });
  await harness.globalLogic.refreshGlobalState();
  const events: Array<{ type: string } & Record<string, unknown>> = [];
  harness.globalLogic.events.listen((event) => {
    events.push(event as { type: string } & Record<string, unknown>);
  });
  return { ...harness, emitters, events, user };
}
