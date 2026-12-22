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
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-logic";
import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";
import { createRpcClient, createRpcServer } from "@/features/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/transports/direct";
import { setupContentScriptTestServices } from "@/services/content-script/tests";
import { createAppRuntimeConfig } from "@/services/shared/runtime-config";

class TestGlobalUILogic extends OptionsScriptGlobalUILogic {
  protected async onInitialize(): Promise<void> {}
}

type RemoteModule = Record<string, (...args: never[]) => unknown>;

/**
 * The background modules that a test serves. Each test gives only the remote
 * functions that the tested workflow calls; a call to another one rejects.
 */
export type GlobalUIHarnessRemote = Record<string, RemoteModule>;

type GlobalUIHarnessInputs = ConstructorParameters<
  typeof TestGlobalUILogic
>[0]["initialInputs"];

export async function setupGlobalUILogicTest(options?: {
  remote?: GlobalUIHarnessRemote;
  remoteEvents?: Record<string, EventEmitter<unknown>>;
  initialUser?: UserDoc;
  /** Extra Logic inputs, for example `deferBootBundleUntilSearchSettled`. */
  initialInputs?: Partial<GlobalUIHarnessInputs>;
}) {
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const remote = options?.remote ?? {};
  const remoteEvents = options?.remoteEvents ?? {};
  const moduleNames = new Set([
    "errorHandling",
    "onboarding",
    ...Object.keys(remote),
    ...Object.keys(remoteEvents),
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
              : (remoteEvents[name] ?? new EventEmitter<unknown>()),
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
  // The Logic treats a runtime without an id as an invalidated extension.
  Object.assign(webExtAPIs.runtime, {
    id: webExtAPIs.runtime.id || "memex-test-extension",
  });
  const webExtension = new WebExtensionService(webExtAPIs.runtime);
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
  await globalLogic.initialize();

  onTestFinished(async () => {
    await globalLogic.cleanup();
    disposeRpcServer();
    rpcTransport.destroy();
    logicRpcTransport.destroy();
  });

  return { globalLogic, capturedErrors, logger, services };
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
