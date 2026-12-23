import { Effect } from "effect";
import { expect, onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type {
  GetSaveContentBulkImportProgressInput,
  GetSaveContentBulkImportProgressOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { UserDoc } from "@app/common/features/users/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import type {
  BulkImportProgressUpdate,
  GlobalUICachedBulkImportProgressState,
} from "@/features/global-ui-state/storage/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import type {
  KindleImportBackgroundEvent,
  KindleImportBackgroundState,
} from "@/features/kindle-import/logic/types";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { DashboardActionBarLogic } from "./dashboard-action-bar-logic";
import { createDeferredRpc, createQueue } from "./test-import-progress";

class TestGlobalUILogic extends OptionsScriptGlobalUILogic {
  protected async onInitialize(): Promise<void> {}
}

export async function setupImportProgressTest(options?: {
  initialUser?: UserDoc;
  initialCachedProgress?: GlobalUICachedBulkImportProgressState | null;
  deferInboxDeletes?: boolean;
}) {
  const kindleReads = createDeferredRpc<void, KindleImportBackgroundState>();
  const bulkReads = createDeferredRpc<
    GetSaveContentBulkImportProgressInput,
    GetSaveContentBulkImportProgressOutput
  >();
  const entityReads = createDeferredRpc<
    { contentIds: string[] },
    ContentEntity[]
  >();
  const inboxDeletes = createDeferredRpc<{ normalizedUrl: string }, void>(
    options?.deferInboxDeletes ? undefined : () => undefined,
  );
  const cacheClears = createQueue<void>();
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const kindleImportEvents = new EventEmitter<KindleImportBackgroundEvent>();

  // The browser storage is the only double of the stored progress.
  const stored = new Map<string, unknown>();
  const initialProgress = options?.initialCachedProgress;
  if (initialProgress) {
    const userId =
      initialProgress.userId ?? options.initialUser?.id ?? "signed-out";
    stored.set(
      `dashboardSaveContentBulkImportProgressJobs:v1:${userId}`,
      structuredClone(initialProgress),
    );
  }
  const storageArea = {
    get: async (keys: string | string[]) =>
      Object.fromEntries(
        [keys].flat().map((key) => [key, structuredClone(stored.get(key))]),
      ),
    set: async (values: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(values))
        stored.set(key, structuredClone(value));
    },
    remove: async (key: string) => {
      stored.delete(key);
      cacheClears.push(undefined);
    },
  } as BrowserStorageArea;
  const globalUIStorage = new GlobalUIStorage({
    storage: storageArea,
    locks: navigator.locks,
  });

  const getSaveContentBulkImportProgress: PageInteractionsBackgroundRemoteInterface["getSaveContentBulkImportProgress"] =
    bulkReads.call;
  const getContentEntities: PageInteractionsBackgroundRemoteInterface["getContentEntities"] =
    entityReads.call;
  const deleteInbox: PageInteractionsBackgroundRemoteInterface["deleteFailedUrlInboxEntryByNormalizedUrl"] =
    inboxDeletes.call;

  const rpcTransport = new DirectRpcTransport();
  const disposeRpcServer = createRpcServer(rpcTransport, {
    errorHandling: { events: errorHandlingEvents, remoteInterface: {} },
    onboarding: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {},
    },
    kindleImport: {
      events: kindleImportEvents,
      remoteInterface: { getStatus: () => kindleReads.call(undefined) },
    },
    globalUI: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {
        getSaveContentBulkImportProgressCache: (userId?: string) =>
          Effect.runPromise(
            globalUIStorage.getSaveContentBulkImportProgressCache(userId),
          ),
        setSaveContentBulkImportProgressCache: (
          value: BulkImportProgressUpdate,
        ) =>
          Effect.runPromise(
            globalUIStorage.setSaveContentBulkImportProgressCache(value),
          ),
        clearSaveContentBulkImportProgressCache: (
          userId?: string,
          knownJobIds?: string[],
        ) =>
          Effect.runPromise(
            globalUIStorage.clearSaveContentBulkImportProgressCache(
              userId,
              knownJobIds,
            ),
          ),
      },
    },
    pageInteractions: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {
        getSaveContentBulkImportProgress,
        getContentEntities,
        deleteFailedUrlInboxEntryByNormalizedUrl: deleteInbox,
      },
    },
  });

  const bgModules: BackgroundModuleRemoteInterfaces =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const runtimeConfig = createAppRuntimeConfig();
  const logger = new MemoryLoggerService();
  const services = {
    ...setupContentScriptTestServices({
      webExtAPIs: setupMockChrome({
        tabId: 1,
        baseUrl: runtimeConfig.publicOrigin,
      }),
      window,
      document,
      runtimeConfig,
      bgModules,
    }),
    logger,
  };
  const globalLogic = new TestGlobalUILogic({
    services,
    bgModules,
    rpcTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    initialInputs: {
      closeTab: () => {},
      disableSystemThemeDetection: true,
      skipStoredThemePreferenceRead: true,
    },
  });
  if (options?.initialUser) {
    globalLogic.acceptAuthenticatedUser(options.initialUser);
  }
  await globalLogic.initialize();

  const uiCapabilities = createAppUICapabilities();
  const actionBar = new DashboardActionBarLogic({
    services,
    globalLogic,
    bgModules,
    initialInputs: {
      events: globalLogic.events,
      uiCapabilities,
      userId: options?.initialUser?.id,
    },
  });

  onTestFinished(async () => {
    await actionBar.cleanup();
    await globalLogic.cleanup();
    disposeRpcServer();
    rpcTransport.destroy();
  });

  return {
    actionBar,
    globalLogic,
    uiCapabilities,
    kindleImportEvents,
    kindleReads: kindleReads.queue,
    bulkReads: bulkReads.queue,
    entityReads: entityReads.queue,
    inboxDeletes: inboxDeletes.queue,
    cacheClears,
    capturedErrors,
    logger,
    hydrate: () => globalLogic.hydrateSaveContentBulkImportProgressFromCache(),
    bulkJob: () => globalLogic.state.saveContentBulkImportProgress?.jobs[0],
    getCache: () => [...stored.values()][0] ?? null,
    expectNoErrors: () => {
      expect(capturedErrors).toEqual([]);
      expect(logger.entries).toEqual([]);
    },
  };
}
