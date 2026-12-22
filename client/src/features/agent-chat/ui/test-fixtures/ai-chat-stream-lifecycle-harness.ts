import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionStartRequest,
  AiRuntimeConnection,
  AiRuntimeModel,
  AiRuntimeTaskSelection,
} from "@app/common/features/ai-runtime";
import type {
  OpenRouterModelSummary,
  ProviderOwnedChatSourcePreparationInput,
  ProviderOwnedChatSourcePreparationOutput,
} from "@app/common/features/ai-chat/types";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { AIChatLogicProps } from "../ai-chat-logic-types";
import type { UserSettings } from "@app/common/features/users/types";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import type { AiExecutionsBackgroundEvent } from "@/features/ai-runtime/logic/types";
import { setupMockChrome } from "@/features/app-runtime/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-logic";
import {
  createRpcClient,
  createRpcServer,
  type RpcCallOptions,
} from "@/features/web-extension-rpc";
import type { RpcContext } from "@/features/web-extension-rpc/rpc-context";
import { DirectRpcTransport } from "@/features/web-extension-rpc/transports/direct";
import { setupContentScriptTestServices } from "@/services/content-script/tests";
import { createAppRuntimeConfig } from "@/services/shared/runtime-config";
import { createAppUICapabilities } from "@/ui-scripts/app-ui-capabilities";
import type { AgentChatBackgroundEvent } from "../../logic/types";
import { AIChatLogic } from "../ai-chat-logic";
import {
  CAPTURED_EXECUTION_IDS,
  DEMO_USER,
  PROVIDER_CONNECTION,
  PROVIDER_MODEL,
  PROVIDER_MODEL_ID,
  buildExecution,
  buildPersistedSteveJobsThread,
  buildProviderRuntimeSettings,
  createCallQueue,
  createWebExtensionRpcStream,
  type Deferred,
} from "./ai-chat-stream-lifecycle-fixtures";
import {
  buildSteveJobsDConferenceLocalhostCopyScenario,
  steveJobsDConferenceLocalhostUserMessage,
  steveJobsDConferenceLocalhostYoutubeEntity,
} from "./steve-jobs-d-conference-localhost-copy";

export type StreamResponseShape = "iterator" | "web-extension-iterable";

type StreamEntry =
  | { kind: "value"; value: AiExecutionEvent }
  | { kind: "done" }
  | { kind: "error"; error: unknown };

export type ControlledExecutionStream = {
  executionId: string;
  signal: AbortSignal | undefined;
  returnCalls: number;
  returned: AsyncIterable<AiExecutionEvent>;
  push: (event: AiExecutionEvent) => void;
  complete: () => void;
  fail: (error: unknown) => void;
};

function createControlledExecutionStream(params: {
  executionId: string;
  signal?: AbortSignal;
  returnError?: Error;
  streamShape?: StreamResponseShape;
}): ControlledExecutionStream {
  const queue: StreamEntry[] = [];
  let waiter: Deferred<IteratorResult<AiExecutionEvent>> | null = null;
  let closed = false;

  const deliver = (entry: StreamEntry) => {
    if (entry.kind !== "value") closed = true;
    if (!waiter) {
      queue.push(entry);
      return;
    }
    const pending = waiter;
    waiter = null;
    if (entry.kind === "value") {
      pending.resolve({ value: entry.value, done: false });
    } else if (entry.kind === "error") {
      pending.reject(entry.error);
    } else {
      pending.resolve({ value: undefined, done: true });
    }
  };

  const iterator: AsyncIterableIterator<AiExecutionEvent> = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next() {
      const next = queue.shift();
      if (next) {
        if (next.kind === "value") {
          return Promise.resolve({ value: next.value, done: false });
        }
        if (next.kind === "error") {
          return Promise.reject(next.error);
        }
        return Promise.resolve({ value: undefined, done: true });
      }
      if (closed) {
        return Promise.resolve({ value: undefined, done: true });
      }
      waiter = Promise.withResolvers<IteratorResult<AiExecutionEvent>>();
      return waiter.promise;
    },
    return() {
      stream.returnCalls += 1;
      closed = true;
      return params.returnError
        ? Promise.reject(params.returnError)
        : Promise.resolve({ value: undefined, done: true });
    },
  };

  const stream: ControlledExecutionStream = {
    executionId: params.executionId,
    signal: params.signal,
    returnCalls: 0,
    returned:
      params.streamShape === "web-extension-iterable"
        ? createWebExtensionRpcStream(iterator)
        : iterator,
    push: (value) => deliver({ kind: "value", value }),
    complete: () => deliver({ kind: "done" }),
    fail: (error) => deliver({ kind: "error", error }),
  };
  return stream;
}

export type PendingStartExecution = {
  request: AiExecutionStartRequest;
  actualExecutionId: string;
  argCount: number;
  rpcOptions: RpcCallOptions | undefined;
} & Deferred<AiExecution>;

export type PendingPreparation = {
  input: ProviderOwnedChatSourcePreparationInput;
  rpcOptions: RpcCallOptions | undefined;
  rpcContextSignal: AbortSignal | undefined;
} & Deferred<ProviderOwnedChatSourcePreparationOutput>;

export async function setupChatStreamLifecycleTest(options?: {
  deferStartExecution?: boolean;
  deferPrepareReferences?: boolean;
  streamShape?: StreamResponseShape;
  streamReturnError?: Error;
  cancelExecutionError?: Error;
  persistedThreadEntities?: ContentEntity[];
  listConnections?: () => Promise<AiRuntimeConnection[]>;
  listConnectionModels?: (connectionId: string) => Promise<AiRuntimeModel[]>;
  refreshConnectionModels?: (connectionId: string) => Promise<AiRuntimeModel[]>;
  fetchOpenRouterModels?: () => Promise<OpenRouterModelSummary[]>;
  /** The settings save throws this error while it is set. */
  settingsUpdate?: { error: Error | null };
  saveOpenRouterApiKey?: (key: string) => Promise<UserSettings>;
  removeOpenRouterApiKey?: () => Promise<UserSettings>;
  onRefreshSettings?: () => void;
  steerExecution?: (executionId: string, prompt: string) => Promise<void>;
  getThread?: (threadId: string) => Promise<ContentEntity[] | null>;
  deleteThread?: (threadId: string) => Promise<void>;
  decideApproval?: (
    executionId: string,
    approvalId: string,
    decision: unknown,
  ) => Promise<void>;
  sharedLinks?: {
    list?: () => Promise<SharedLibraryEntryLinkListItem[]>;
    ensure?: (contentId: string) => Promise<SharedLibraryEntryLinkListItem>;
  };
  /** Inputs that replace the default inputs of the Logic. */
  initialInputs?: Partial<AIChatLogicProps>;
}) {
  const scenario = buildSteveJobsDConferenceLocalhostCopyScenario();
  const defaultPreparationOutput: ProviderOwnedChatSourcePreparationOutput = {
    contentEntityIds: [steveJobsDConferenceLocalhostYoutubeEntity.id],
    contentEntities: [steveJobsDConferenceLocalhostYoutubeEntity],
    contentProcessingRequestIds: [],
    hydratedReferenceIdMap: {},
    selectorContentEntityIds: [],
    sources: [],
    annotations: [],
  };

  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorWaiters: Array<{ count: number; resolve: () => void }> = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
    for (let i = errorWaiters.length - 1; i >= 0; i -= 1) {
      if (capturedErrors.length >= errorWaiters[i].count) {
        errorWaiters.splice(i, 1)[0].resolve();
      }
    }
  });

  const startRequests: AiExecutionStartRequest[] = [];
  const pendingStarts = createCallQueue<PendingStartExecution>();
  const pendingPreparations = createCallQueue<PendingPreparation>();
  const streams = createCallQueue<ControlledExecutionStream>();
  const cancelledExecutionIds: string[] = [];
  const getThreadCalls: string[] = [];
  const deletedThreadIds: string[] = [];
  let executionCounter = 0;

  const rpcTransport = new DirectRpcTransport();
  let latestRpcOptions: RpcCallOptions | undefined;
  const baseRpcCall = rpcTransport.call;
  rpcTransport.call = (moduleName, methodName, args, callOptions) => {
    latestRpcOptions = callOptions;
    try {
      return baseRpcCall(moduleName, methodName, args, callOptions);
    } finally {
      latestRpcOptions = undefined;
    }
  };

  let storedSettings: UserSettings | null = null;
  const settingsSaves: UserSettings[] = [];
  const disposeRpcServer = createRpcServer(rpcTransport, {
    chatgptComposer: {
      events: new EventEmitter<unknown>(),
      remoteInterface: { hasHostConnection: async () => false },
    },
    settings: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {
        getLocalSetting: async () => null,
        getSettings: async () => storedSettings,
        refreshSettings: async () => {
          options?.onRefreshSettings?.();
          return storedSettings;
        },
        updateSettings: async (next: UserSettings) => {
          if (options?.settingsUpdate?.error)
            throw options.settingsUpdate.error;
          storedSettings = next;
          settingsSaves.push(next);
          return next;
        },
        fetchOpenRouterModels: async () =>
          options?.fetchOpenRouterModels ? options.fetchOpenRouterModels() : [],
        saveOpenRouterApiKey: async (key: string) => {
          if (!options?.saveOpenRouterApiKey) throw new Error("Not set up");
          storedSettings = await options.saveOpenRouterApiKey(key);
          return storedSettings;
        },
        removeOpenRouterApiKey: async () => {
          if (!options?.removeOpenRouterApiKey) throw new Error("Not set up");
          storedSettings = await options.removeOpenRouterApiKey();
          return storedSettings;
        },
      },
    },
    search: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {
        listSharedLibraryEntryLinks: async () => ({
          links: options?.sharedLinks?.list
            ? await options.sharedLinks.list()
            : [],
        }),
        ensureSharedLibraryEntryLink: async (input: { contentId: string }) => {
          if (!options?.sharedLinks?.ensure) throw new Error("Not set up");
          return options.sharedLinks.ensure(input.contentId);
        },
      },
    },
    searchPersistence: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {
        getGridMaxColumnCount: async () => null,
        getSelectedContentIds: async () => [],
        getPendingMobileSharePayload: async () => null,
      },
    },
    onboarding: {
      events: new EventEmitter<unknown>(),
      remoteInterface: { trackSummarizeStart: async () => undefined },
    },
    mediaTranscription: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {},
    },
    errorHandling: { events: errorHandlingEvents, remoteInterface: {} },
    aiChat: {
      events: new EventEmitter<AgentChatBackgroundEvent>(),
      remoteInterface: {
        isDebugAskAIEnabled: async () => false,
        getThread: async (
          threadId: string,
        ): Promise<ContentEntity[] | null> => {
          getThreadCalls.push(threadId);
          if (options?.getThread) return options.getThread(threadId);
          return (
            options?.persistedThreadEntities ?? [
              buildPersistedSteveJobsThread(),
              steveJobsDConferenceLocalhostYoutubeEntity,
            ]
          );
        },
        getThreads: async () => [],
        deleteThread: async (threadId: string) => {
          deletedThreadIds.push(threadId);
          await options?.deleteThread?.(threadId);
        },
        prepareProviderRuntimeReferences(
          this: { rpcContext?: RpcContext },
          input: ProviderOwnedChatSourcePreparationInput,
        ): Promise<ProviderOwnedChatSourcePreparationOutput> {
          const deferred =
            Promise.withResolvers<ProviderOwnedChatSourcePreparationOutput>();
          pendingPreparations.push({
            input,
            rpcOptions: latestRpcOptions,
            rpcContextSignal: this.rpcContext?.signal,
            ...deferred,
          });
          if (!options?.deferPrepareReferences) {
            deferred.resolve(defaultPreparationOutput);
          }
          return deferred.promise;
        },
      },
    },
    aiExecutions: {
      events: new EventEmitter<AiExecutionsBackgroundEvent>(),
      remoteInterface: {
        resolveTaskSelection: async (): Promise<AiRuntimeTaskSelection> => ({
          connection: PROVIDER_CONNECTION,
          modelId: PROVIDER_MODEL_ID,
        }),
        listConnections: async () =>
          options?.listConnections
            ? options.listConnections()
            : [PROVIDER_CONNECTION],
        listConnectionModels: async (connectionId: string) =>
          options?.listConnectionModels
            ? options.listConnectionModels(connectionId)
            : [PROVIDER_MODEL],
        refreshConnectionModels: async (connectionId: string) =>
          options?.refreshConnectionModels
            ? options.refreshConnectionModels(connectionId)
            : [PROVIDER_MODEL],
        startExecution(
          request: AiExecutionStartRequest,
          ...rest: unknown[]
        ): Promise<AiExecution> {
          const callOptions = latestRpcOptions;
          startRequests.push(request);
          executionCounter += 1;
          const actualExecutionId =
            CAPTURED_EXECUTION_IDS[executionCounter - 1] ?? crypto.randomUUID();
          const deferred = Promise.withResolvers<AiExecution>();
          pendingStarts.push({
            request,
            actualExecutionId,
            argCount: 1 + rest.length,
            rpcOptions: callOptions,
            ...deferred,
          });
          if (!options?.deferStartExecution) {
            deferred.resolve(buildExecution(request, actualExecutionId));
          }
          return deferred.promise;
        },
        streamExecution(
          this: { rpcContext?: RpcContext },
          executionId: string,
        ): AsyncIterable<AiExecutionEvent> {
          const controlled = createControlledExecutionStream({
            executionId,
            signal: this.rpcContext?.signal,
            returnError: options?.streamReturnError,
            streamShape: options?.streamShape,
          });
          streams.push(controlled);
          return controlled.returned;
        },
        cancelExecution: async (executionId: string): Promise<void> => {
          cancelledExecutionIds.push(executionId);
          if (options?.cancelExecutionError) {
            throw options.cancelExecutionError;
          }
        },
        steerExecution: async (executionId: string, prompt: string) => {
          await options?.steerExecution?.(executionId, prompt);
        },
        decideApproval: async (
          executionId: string,
          approvalId: string,
          decision: unknown,
        ) => {
          await options?.decideApproval?.(executionId, approvalId, decision);
        },
      },
    },
  });

  const bgModules: BackgroundModuleRemoteInterfaces =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const runtimeConfig = createAppRuntimeConfig();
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
    logger: new MemoryLoggerService(),
  };
  const globalLogic = new OptionsScriptGlobalUILogic({
    services,
    bgModules,
    rpcTransport,
    initialInputs: {
      closeTab: () => {},
      disableSystemThemeDetection: true,
      skipStoredThemePreferenceRead: true,
    },
  });
  globalLogic.acceptAuthenticatedUser(DEMO_USER);
  globalLogic.addContentEntitiesToCache(
    Object.values(scenario.contentEntities),
  );
  await globalLogic.plugins.settings.syncFromUserProfile(DEMO_USER, null);
  const defaultSettings = globalLogic.plugins.settings.state.settings;
  if (!defaultSettings) {
    throw new Error("Expected default settings after syncFromUserProfile");
  }
  storedSettings = buildProviderRuntimeSettings(defaultSettings);
  await globalLogic.plugins.settings.syncFromUserProfile(
    DEMO_USER,
    storedSettings,
  );

  const uiErrors: string[] = [];
  const unsubscribeUiErrors = globalLogic.events.listen((event) => {
    if (event.type === "showError") uiErrors.push(event.message);
  });

  const logic = new AIChatLogic({
    services,
    bgModules,
    globalLogic,
    initialInputs: {
      events: globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      displayContext: "dashboard",
      hasUser: true,
      hasAuthSession: true,
      ...options?.initialInputs,
    },
  });
  await logic.initialize();

  const waitForState = (
    predicate: (state: AIChatLogic["state"]) => boolean,
  ): Promise<void> => {
    if (predicate(logic.state)) return Promise.resolve();
    const { promise, resolve } = Promise.withResolvers<void>();
    const unsubscribe = logic.subscribe(() => {
      if (predicate(logic.state)) {
        unsubscribe();
        resolve();
      }
    });
    return promise;
  };

  return {
    logic,
    globalLogic,
    services,
    capturedErrors,
    uiErrors,
    startRequests,
    pendingStarts,
    pendingPreparations,
    streams,
    cancelledExecutionIds,
    getThreadCalls,
    deletedThreadIds,
    settingsSaves,
    defaultPreparationOutput,
    sendSteveJobsPrompt: (messageId = 1) =>
      logic.sendMessage(messageId, {
        queuedContent: steveJobsDConferenceLocalhostUserMessage.content,
        bypassAuthGate: true,
        bypassClientActionGate: true,
      }),
    waitForPartialMarkdown: () =>
      waitForState(
        (state) =>
          state.isStreaming &&
          (state.streamingMarkdown?.includes("Steve Jobs to appear on stage") ??
            false),
      ),
    waitForCapturedErrors: (count: number): Promise<void> => {
      if (capturedErrors.length >= count) return Promise.resolve();
      const { promise, resolve } = Promise.withResolvers<void>();
      errorWaiters.push({ count, resolve });
      return promise;
    },
    dispose: async () => {
      unsubscribeUiErrors();
      await logic.cleanup();
      disposeRpcServer();
      rpcTransport.destroy();
    },
  };
}
