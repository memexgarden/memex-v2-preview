import { Effect, type Scope } from "effect";
import { validateApiKey } from "../../subscription-auth/utils/validate-api-key";
import type { handleExecutionRequest } from "../../provider-execution/handlers/execution-routes";
import { createLoginBridges } from "../../subscription-auth/adapters/login-bridges";
import { createClient } from "@supabase/supabase-js";
import type { AiRuntimeConnection } from "@app/common/features/ai-runtime/types";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import { ProviderConnectionsLogic } from "../../subscription-auth/logic/provider-connections-logic";
import { SubscriptionAuthCoordinator } from "../../subscription-auth/utils/subscription-auth-coordinator";
import { SubscriptionCredentialLogic } from "../../subscription-auth/logic/subscription-credential-logic";
import { SubscriptionTokenRefreshService } from "../../subscription-auth/services/subscription-token-refresh-service";
import { SubscriptionKeepAliveLogic } from "../../subscription-auth/logic/subscription-keep-alive-logic";
import { ConnectionValidationLogic } from "../../subscription-auth/logic/connection-validation-logic";
import { NativeSubscriptionValidationService } from "../../subscription-auth/services/native-subscription-validation-service";
import { KimiSubscriptionValidationService } from "../../subscription-auth/services/kimi-subscription-validation-service";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import { AutoTaggingRetryService } from "../../subscription-auth/services/auto-tagging-retry-service";
import { ChatgptIdentityService } from "../../subscription-auth/services/chatgpt-identity-service";
import { ClaudeIdentityService } from "../../subscription-auth/services/claude-identity-service";
import { GrokIdentityService } from "../../subscription-auth/services/grok-identity-service";
import { ProviderAdapterRegistry } from "../../provider-adapters/adapters/adapter-registry";
import { ClaudeCodeAdapter } from "../../provider-adapters/adapters/claude-code-adapter";
import { CodexAppServerAdapter } from "../../provider-adapters/adapters/codex-app-server-adapter";
import { GrokAcpAdapter } from "../../provider-adapters/adapters/grok-acp-adapter";
import { KimiAcpAdapter } from "../../provider-adapters/adapters/kimi-acp-adapter";
import { QwenAcpAdapter } from "../../provider-adapters/adapters/qwen-acp-adapter";
import { OpenRouterCodexAdapter } from "../../provider-adapters/adapters/openrouter-codex-adapter";
import { MuseSessionAdapter } from "../../provider-adapters/adapters/muse-session-adapter";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import { TaskSelectionLogic } from "../../provider-execution/logic/task-selection-logic";
import { ChatIndexingService } from "../../provider-execution/services/chat-indexing-service";
import { ExecutionCoordinator } from "../../provider-execution/utils/execution-coordinator";
import { TaskPreferenceLogic } from "../../provider-execution/logic/task-preference-logic";
import { ExecutionRequestLogic } from "../../provider-execution/logic/execution-request-logic";
import { ExecutionCapacity } from "../../provider-execution/utils/execution-capacity";
import { NodeProcessExecutor } from "../../provider-execution/utils/process-executor";
import { RailwayProviderProcessRunner } from "../../provider-execution/utils/provider-process-runner";
import { ExecutionWorkspaceManager } from "../../provider-execution/utils/workspace-manager";
import {
  readProviderProcessEnvironment,
  type ProviderRuntimeEnv,
} from "../utils/env";
import { ProviderModelCatalog } from "../../provider-models/utils/provider-model-catalog";
import { ProviderModelCatalogStorage } from "../../provider-models/storage/provider-model-catalog-storage";
import { ModelCatalogRefreshLogic } from "../../provider-models/logic/model-catalog-refresh-logic";
import { readAfterFirstFill } from "../../provider-models/utils/read-after-first-fill";
import { RuntimeEncryption } from "../utils/encryption";
import { createRuntimeScope, runRuntimeEffect } from "../utils/runtime-scope";
import { NativeStateHomeManager } from "../../provider-state/utils/native-state-home";
import { ObjectStorageNativeStateCheckpointStore } from "../../provider-state/utils/object-storage-state-checkpoint-store";
import { streamExecution } from "../../provider-execution/utils/stream-execution";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { CodexSessionStateStorage } from "../../provider-state/storage/codex-session-state-storage";

/** Constructs the Services, Storage and Logic of the provider runtime, once per process. */
export function createProviderRuntime(
  env: ProviderRuntimeEnv,
  options: {
    processScope?: Scope.Scope;
    fetch?: typeof globalThis.fetch;
  } = {},
) {
  const { fetch = globalThis.fetch } = options;
  const db = createClient(env.apiUrl, env.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: withMemexApiRequests(fetch, [env.apiUrl]) },
  });
  // memex-auth does not accept the database key. This key can only read an account
  // and update its user metadata.
  const { admin: authAdmin } = createClient(env.apiUrl, env.authKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: withMemexApiRequests(fetch, [env.apiUrl]) },
  }).auth;
  const encryption = new RuntimeEncryption(env.encryptionKey);
  const storage = new AiRuntimeStorage({ db, encryption });
  const processes = new NodeProcessExecutor(
    readProviderProcessEnvironment(process.env),
  );
  const credentials = new SubscriptionCredentialLogic({
    storage,
    files: new SubscriptionCredentialFiles(env.authRoot, encryption),
    refresher: new SubscriptionTokenRefreshService({
      processes,
      codexCommand: env.codexCommand,
      fetch,
    }),
  });
  const subscriptionKeepAlive = new SubscriptionKeepAliveLogic({
    storage,
    credentials,
  });
  const modelCatalog = new ProviderModelCatalog(processes, {
    codex: env.codexCommand,
    claude: env.claudeCommand,
    grok: env.grokCommand,
    muse: env.museCommand,
    kimi: env.kimiCommand,
    qwen: env.qwenCommand,
  });
  const providerModelCatalog = new ProviderModelCatalogStorage({ db });
  const modelCatalogRefresh = new ModelCatalogRefreshLogic({
    storage: {
      aiRuntime: storage,
      providerModelCatalog,
    },
    discover: (account, signal) =>
      connections.discoverModels({ ...account, signal }),
  });
  const codexSessionState = new CodexSessionStateStorage();
  const adapters = new ProviderAdapterRegistry([
    new CodexAppServerAdapter(env.codexCommand, codexSessionState),
    new ClaudeCodeAdapter(env.claudeCommand),
    new GrokAcpAdapter(env.grokCommand),
    new MuseSessionAdapter(env.museCommand),
    new KimiAcpAdapter(env.kimiCommand),
    new QwenAcpAdapter(env.qwenCommand),
    new OpenRouterCodexAdapter(
      env.codexCommand,
      codexSessionState,
      env.openRouterBaseUrl,
    ),
  ]);
  const eventPublisher = new DurableEventPublisher(
    storage,
    createRuntimeScope({ parent: options.processScope }),
  );
  const stateTransfers = new AbortController();
  const executionCapacity = new ExecutionCapacity({
    maxConcurrentSummariesPerUser: env.maxConcurrentSummariesPerUser,
    maxConcurrentExecutionsPerUser: env.maxConcurrentExecutionsPerUser,
    maxConcurrentExecutions: env.maxConcurrentExecutions,
  });
  const executionCoordinator = new ExecutionCoordinator(
    storage,
    adapters,
    new RailwayProviderProcessRunner(processes),
    new NativeStateHomeManager(
      new ObjectStorageNativeStateCheckpointStore(
        (signal) =>
          new ObjectStorageService({
            fetch: (input, init) => fetch(input, { ...init, signal }),
            publicOrigin: env.apiUrl,
            serviceKey: env.storageKey,
          }),
        encryption,
        stateTransfers.signal,
      ),
    ),
    new ExecutionWorkspaceManager(env.workspaceRoot),
    eventPublisher,
    env.memexMcpUrl,
    credentials,
    new ChatIndexingService({
      fetch: withMemexApiRequests(fetch, [env.apiUrl]),
      apiUrl: env.apiUrl,
      internalServiceToken: env.internalServiceToken,
    }),
    executionCapacity,
    options.processScope,
  );
  const taskPreferences = new TaskPreferenceLogic({ storage });
  const taskSelection = new TaskSelectionLogic({
    storage,
    listConnectionModels: (params) => modelCatalogRefresh.list(params),
    listCachedConnectionModels: (connection) =>
      modelCatalogRefresh.listCached(connection),
    readAfterFirstFill: (read) =>
      readAfterFirstFill({ read, isFilled: providerModelCatalog.isFilled() }),
  });
  const executionRequests = new ExecutionRequestLogic({
    storage,
    createForTask: (userId, taskKind, prepareRequest) =>
      executionCoordinator.createForTask(userId, taskKind, prepareRequest),
    resolveForExecution: (params) => taskSelection.resolveForExecution(params),
  });
  const autoTaggingRetry = new AutoTaggingRetryService({
    fetch: withMemexApiRequests(fetch, [env.apiUrl]),
    apiUrl: env.apiUrl,
    internalServiceToken: env.internalServiceToken,
  });
  const retryAutoTagging = (connection: AiRuntimeConnection) =>
    autoTaggingRetry.start(connection);
  const subscriptionAuth = new SubscriptionAuthCoordinator(
    processes,
    storage,
    {
      codex: env.codexCommand,
      claude: env.claudeCommand,
      grok: env.grokCommand,
      muse: env.museCommand,
      kimi: env.kimiCommand,
      qwen: env.qwenCommand,
      openrouter: env.codexCommand,
    },
    {
      codex: adapters.get("codex").capabilities,
      claude: adapters.get("claude").capabilities,
      grok: adapters.get("grok").capabilities,
      muse: adapters.get("muse").capabilities,
      kimi: adapters.get("kimi").capabilities,
      qwen: adapters.get("qwen").capabilities,
      openrouter: adapters.get("openrouter").capabilities,
    },
    retryAutoTagging,
  );

  const connections = new ProviderConnectionsLogic({
    logger: new ConsoleLoggerService({ minLevel: "info" }),
    storage,
    validateApiKey,
    capabilities: (provider) => adapters.get(provider).capabilities,
    initializeModels: initializeConnectionModels,
    onConnected: retryAutoTagging,
    cancelConnection: (userId, connectionId) =>
      executionCoordinator.cancelConnection(userId, connectionId),
    acquireCredentials: (params) => credentials.acquire(params),
    listModels: (params) => modelCatalog.list(params),
  });

  const grokIdentity = new GrokIdentityService();
  const nativeValidation = new NativeSubscriptionValidationService({
    processes,
    commands: {
      codex: env.codexCommand,
      claude: env.claudeCommand,
      muse: env.museCommand,
    },
  });
  const kimiValidation = new KimiSubscriptionValidationService();
  const connectionValidation = new ConnectionValidationLogic({
    storage,
    credentials,
    subscriptions: {
      validate(params) {
        if (params.provider === "grok")
          return Effect.asVoid(grokIdentity.verifyLogin(params.credential));
        return params.provider === "kimi"
          ? kimiValidation.validate(params)
          : nativeValidation.validate(params);
      },
    },
    validateApiKey,
    onConnected: retryAutoTagging,
  });
  const logins = createLoginBridges({
    env,
    subscriptionAuth,
    encryption,
    identities: {
      chatgpt: new ChatgptIdentityService(),
      claude: new ClaudeIdentityService(),
      grok: grokIdentity,
    },
    accounts: {
      storage,
      authAdmin,
      capabilities: (provider) => adapters.get(provider).capabilities,
      onConnected: (connection) => {
        initializeConnectionModels(connection);
        retryAutoTagging(connection);
      },
    },
  });

  function initializeConnectionModels(connection?: AiRuntimeConnection): void {
    if (!connection) return;
    void runRuntimeEffect(
      modelCatalogRefresh.initializeConnection({
        userId: connection.userId,
        connectionId: connection.id,
      }),
    ).catch((error) => {
      console.error("Initial account model catalog discovery failed", {
        connectionId: connection.id,
        error,
      });
    });
  }

  const connectionRoutes = {
    connections,
    subscriptionAuth,
    connectionValidation,
    models: modelCatalogRefresh,
    initializeModels: initializeConnectionModels,
  };
  const preferenceRoutes = { taskSelection, taskPreferences };
  const executionRoutes: Parameters<typeof handleExecutionRequest>[0] = {
    executionRequests,
    executionCoordinator,
    streamExecution: (params) =>
      streamExecution({
        ...params,
        executionRequests,
        eventPublisher,
        storage,
        processScope: options.processScope,
      }),
  };

  return {
    autoTaggingRetry,
    executionCapacity,
    executionCoordinator,
    subscriptionAuth,
    subscriptionKeepAlive,
    modelCatalogRefresh,
    /** Its abort ends the transfers of the saved states. */
    stateTransfers,
    connections,
    credentials,
    processes,
    adapters,
    logins,
    connectionRoutes,
    preferenceRoutes,
    executionRoutes,
  };
}
