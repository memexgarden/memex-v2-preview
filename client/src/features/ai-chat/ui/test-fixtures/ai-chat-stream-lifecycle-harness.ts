import type { SharedLibraryEntryLinkListItem } from "@app/common/features/sharing/types";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionStartRequest,
  AiRuntimeTaskSelection,
} from "@app/common/features/ai-runtime/services/types";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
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
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { AiExecutionsBackgroundEvent } from "@/features/ai-runtime/logic/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { createEditorVoiceInputs } from "@/features/app-runtime/ui/create-editor-voice-inputs";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import {
  createRpcClient,
  createRpcServer,
  type RpcCallOptions,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { RpcContext } from "@/features/web-extension-rpc/types";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { buildReferenceRuntime } from "@/features/editor/utils/reference-utils";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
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
  type Deferred,
} from "./ai-chat-stream-lifecycle-fixtures";
import {
  buildSteveJobsDConferenceLocalhostCopyScenario,
  steveJobsDConferenceLocalhostUserMessage,
  steveJobsDConferenceLocalhostYoutubeEntity,
} from "./steve-jobs-d-conference-localhost-copy";
import {
  createControlledExecutionStream,
  type ControlledExecutionStream,
  type StreamResponseShape,
} from "./ai-chat-execution-stream";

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
  cancelExecution?: (executionId: string) => Promise<void>;
  persistedThreadEntities?: ContentEntity[];
  listConnections?: () => Promise<AiRuntimeConnection[]>;
  listConnectionModels?: (connectionId: string) => Promise<AiRuntimeModel[]>;
  refreshConnectionModels?: (connectionId: string) => Promise<AiRuntimeModel[]>;
  fetchOpenRouterModels?: () => Promise<OpenRouterModelSummary[]>;
  resolveTaskSelection?: () => Promise<AiRuntimeTaskSelection>;
  /** The settings save throws this error while it is set. */
  settingsUpdate?: { error: Error | null };
  /** Each settings save waits for this before it saves or fails. */
  beforeSettingsUpdate?: () => Promise<void>;
  saveOpenRouterApiKey?: (key: string) => Promise<UserSettings>;
  removeOpenRouterApiKey?: () => Promise<UserSettings>;
  onRefreshSettings?: () => void;
  steerExecution?: (executionId: string, prompt: string) => Promise<void>;
  trackSummarizeStart?: (input: { url: string }) => Promise<void>;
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

  const logger = new MemoryLoggerService();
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
  const taskSelections: Array<
    { modelId?: string; connectionId?: string } | undefined
  > = [];
  const pendingStarts = createCallQueue<PendingStartExecution>();
  const pendingPreparations = createCallQueue<PendingPreparation>();
  const streams = createCallQueue<ControlledExecutionStream>();
  const cancelledExecutionIds: string[] = [];
  const getThreadCalls: string[] = [];
  const deletedThreadIds: string[] = [];
  let executionCounter = 0;

  const rpcTransport = new DirectRpcTransport();
  let latestRpcOptions: RpcCallOptions | undefined;
  const rpcSignals: Array<{ call: string; signal: AbortSignal | undefined }> =
    [];
  const baseRpcCall = rpcTransport.call;
  rpcTransport.call = (moduleName, methodName, args, callOptions) => {
    latestRpcOptions = callOptions;
    rpcSignals.push({
      call: `${String(moduleName)}.${methodName}`,
      signal: callOptions?.signal,
    });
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
          await options?.beforeSettingsUpdate?.();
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
      remoteInterface: {
        trackSummarizeStart: async (input: { url: string }) => {
          await options?.trackSummarizeStart?.(input);
        },
      },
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
        resolveTaskSelection: async (
          _taskKind: string,
          selection?: { modelId?: string; connectionId?: string },
        ): Promise<AiRuntimeTaskSelection> => {
          taskSelections.push(selection);
          if (options?.resolveTaskSelection)
            return options.resolveTaskSelection();
          return {
            connection: PROVIDER_CONNECTION,
            modelId: PROVIDER_MODEL_ID,
          };
        },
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
          await options?.cancelExecution?.(executionId);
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
    logger,
  };
  const globalLogic = new OptionsScriptGlobalUILogic({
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
    createVoiceInputs: createEditorVoiceInputs,
    initialInputs: {
      events: globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      buildReferenceRuntime,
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
    logger,
    uiErrors,
    startRequests,
    taskSelections,
    pendingStarts,
    pendingPreparations,
    streams,
    cancelledExecutionIds,
    getThreadCalls,
    /** The signal of each request that the chat sent for this call. */
    signalsOf: (call: string) =>
      rpcSignals
        .filter((request) => request.call === call)
        .map((request) => request.signal),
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
