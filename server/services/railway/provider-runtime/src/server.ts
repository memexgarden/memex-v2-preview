import { validateApiKey } from "./features/subscription-auth/utils/validate-api-key";
import {
  corsHeaders,
  header,
  wantsNdjson,
} from "./features/core/utils/request-headers";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createClient } from "@supabase/supabase-js";
import {
  type AiExecutionEvent,
  type AiExecutionStartRequest,
  type AiRuntimeProvider,
  type AiRuntimeConnection,
} from "@app/common/features/ai-runtime";
import {
  assertUserCanWrite,
  ReadOnlyDemoAccountError,
} from "@app/common/features/demo-mode/read-only-error";
import { isDemoUserId } from "@app/common/features/demo-mode/types";
import { withMemexApiRequests } from "@app/common/features/self-hosting/api-client-fetch";
import type { OpenRouterBillingCredential } from "@app/common/features/ai-runtime/provider-runtime-service";
import {
  createIdleSleepController,
  listenServerWithSocketActivation,
} from "@app/common/utils/runtime-idle-sleep";
import { ObjectStorageService } from "@app/common/features/object-storage/service";
import {
  AuthServiceUnavailableError,
  authenticateRuntimeRequest,
} from "./features/core/utils/request-auth";
import { ProviderConnectionsLogic } from "./features/subscription-auth/logic/provider-connections-logic";
import {
  isTerminalCeremony,
  SubscriptionAuthCoordinator,
} from "./features/subscription-auth/utils/subscription-auth-coordinator";
import { SubscriptionCredentialLogic } from "./features/subscription-auth/logic/subscription-credential-logic";
import { SubscriptionTokenRefreshService } from "./features/subscription-auth/services/subscription-token-refresh-service";
import { SubscriptionKeepAliveLogic } from "./features/subscription-auth/logic/subscription-keep-alive-logic";
import { ConnectionValidationLogic } from "./features/subscription-auth/logic/connection-validation-logic";
import { NativeSubscriptionValidationService } from "./features/subscription-auth/services/native-subscription-validation-service";
import { KimiSubscriptionValidationService } from "./features/subscription-auth/services/kimi-subscription-validation-service";
import { SubscriptionCredentialFiles } from "./features/provider-state/utils/subscription-credential-files";
import { ChatgptIdentityService } from "./features/subscription-auth/services/chatgpt-identity-service";
import {
  ChatgptLoginBridge,
  CHATGPT_IDENTITY_PROVIDER,
} from "./features/subscription-auth/adapters/chatgpt-login-bridge";
import { ClaudeIdentityService } from "./features/subscription-auth/services/claude-identity-service";
import {
  ClaudeLoginBridge,
  CLAUDE_IDENTITY_PROVIDER,
} from "./features/subscription-auth/adapters/claude-login-bridge";
import { GrokIdentityService } from "./features/subscription-auth/services/grok-identity-service";
import {
  GrokLoginBridge,
  GROK_IDENTITY_PROVIDER,
} from "./features/subscription-auth/adapters/grok-login-bridge";
import { ProviderAdapterRegistry } from "./features/provider-adapters/adapters/adapter-registry";
import { ClaudeCodeAdapter } from "./features/provider-adapters/adapters/claude-code-adapter";
import { CodexAppServerAdapter } from "./features/provider-adapters/adapters/codex-app-server-adapter";
import { GrokAcpAdapter } from "./features/provider-adapters/adapters/grok-acp-adapter";
import { KimiAcpAdapter } from "./features/provider-adapters/adapters/kimi-acp-adapter";
import { QwenAcpAdapter } from "./features/provider-adapters/adapters/qwen-acp-adapter";
import { OpenRouterCodexAdapter } from "./features/provider-adapters/adapters/openrouter-codex-adapter";
import { MuseSessionAdapter } from "./features/provider-adapters/adapters/muse-session-adapter";
import {
  AI_RUNTIME_PROVIDERS,
  aiRuntimeProviderSupportsSubscription,
} from "./features/core/utils/common-runtime-values";
import { DurableEventPublisher } from "./features/provider-state/utils/append-only-event-publisher";
import { TaskSelectionLogic } from "./features/provider-execution/logic/task-selection-logic";
import { AiConnectionUnavailableError } from "./features/provider-execution/utils/ai-connection-unavailable-error";
import { ExecutionCoordinator } from "./features/provider-execution/utils/execution-coordinator";
import { TaskPreferenceLogic } from "./features/provider-execution/logic/task-preference-logic";
import {
  ExecutionRequestLogic,
  isTaskKind,
} from "./features/provider-execution/logic/execution-request-logic";
import {
  ExecutionCapacity,
  ExecutionCapacityError,
} from "./features/provider-execution/utils/execution-capacity";
import { NodeProcessExecutor } from "./features/provider-execution/utils/process-executor";
import { RailwayProviderProcessRunner } from "./features/provider-execution/utils/provider-process-runner";
import { ExecutionWorkspaceManager } from "./features/provider-execution/utils/workspace-manager";
import {
  loadEnv,
  readProviderProcessEnvironment,
} from "./features/core/utils/env";
import {
  encodeNdjson,
  getBearerToken,
  readJsonBody,
  writeJson,
} from "./features/core/utils/http";
import { ProviderModelCatalog } from "./features/provider-models/utils/provider-model-catalog";
import { ProviderModelCatalogStorage } from "./features/provider-models/storage/provider-model-catalog-storage";
import { ModelCatalogRefreshLogic } from "./features/provider-models/logic/model-catalog-refresh-logic";
import { ModelCatalogPendingError } from "./features/provider-models/utils/model-catalog-pending-error";
import { RuntimeEncryption } from "./features/core/utils/encryption";
import { NativeStateHomeManager } from "./features/provider-state/utils/native-state-home";
import { ObjectStorageNativeStateCheckpointStore } from "./features/provider-state/utils/object-storage-state-checkpoint-store";
import { streamExecution } from "./features/provider-execution/utils/stream-execution";
import { AiRuntimeStorage } from "./features/provider-state/storage/ai-runtime-storage";
import { applyBackendNetworkDefaults } from "../../../../launcher/network-defaults.mjs";

applyBackendNetworkDefaults();
const env = loadEnv();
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
const storage = new AiRuntimeStorage(db, encryption);
const processes = new NodeProcessExecutor(
  readProviderProcessEnvironment(process.env),
);
const credentials = new SubscriptionCredentialLogic(
  storage,
  new SubscriptionCredentialFiles(env.authRoot, encryption),
  new SubscriptionTokenRefreshService({
    processes,
    codexCommand: env.codexCommand,
  }),
);
const subscriptionKeepAlive = new SubscriptionKeepAliveLogic(
  storage,
  credentials,
);
const modelCatalog = new ProviderModelCatalog(processes, {
  codex: env.codexCommand,
  claude: env.claudeCommand,
  grok: env.grokCommand,
  muse: env.museCommand,
  kimi: env.kimiCommand,
  qwen: env.qwenCommand,
});
const modelCatalogRefresh = new ModelCatalogRefreshLogic({
  storage: {
    aiRuntime: storage,
    providerModelCatalog: new ProviderModelCatalogStorage(db),
  },
  discover: (account) => connections.discoverModels(account),
});
const adapters = new ProviderAdapterRegistry([
  new CodexAppServerAdapter(env.codexCommand),
  new ClaudeCodeAdapter(env.claudeCommand),
  new GrokAcpAdapter(env.grokCommand),
  new MuseSessionAdapter(env.museCommand),
  new KimiAcpAdapter(env.kimiCommand),
  new QwenAcpAdapter(env.qwenCommand),
  new OpenRouterCodexAdapter(env.codexCommand),
]);
const eventPublisher = new DurableEventPublisher(storage);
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
      new ObjectStorageService({
        fetch: globalThis.fetch,
        publicOrigin: env.apiUrl,
        serviceKey: env.storageKey,
      }),
      encryption,
    ),
  ),
  new ExecutionWorkspaceManager(env.workspaceRoot),
  eventPublisher,
  env.memexMcpUrl,
  credentials,
  executionCapacity,
);
const taskPreferences = new TaskPreferenceLogic({ storage });
const taskSelection = new TaskSelectionLogic(
  storage,
  listConnectionModelsForUser,
  (connection) => modelCatalogRefresh.listCached(connection),
);
const executionRequests = new ExecutionRequestLogic({
  storage,
  createForTask: (userId, taskKind, prepareRequest) =>
    executionCoordinator.createForTask(userId, taskKind, prepareRequest),
  resolveForExecution: (params) => taskSelection.resolveForExecution(params),
});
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
);

const connections = new ProviderConnectionsLogic({
  storage,
  validateApiKey,
  capabilities: (provider) => adapters.get(provider).capabilities,
  initializeModels: initializeConnectionModels,
  cancelConnection: (userId, connectionId) =>
    executionCoordinator.cancelConnection(userId, connectionId),
  acquireCredentials: (params) => credentials.acquire(params),
  listModels: (params) => modelCatalog.list(params),
});

async function getLoginSubjects(userId: string, provider: string) {
  const { data, error } = await authAdmin.getUserById(userId);
  if (error) throw error;
  const subjects = new Set<string>();
  for (const entry of data.user.identities ?? []) {
    const subject = entry.identity_data?.sub;
    if (entry.provider === provider && typeof subject === "string" && subject)
      subjects.add(subject);
  }
  return subjects;
}

const chatgptIdentity = new ChatgptIdentityService();
const chatgptLogin = env.chatgptLogin
  ? new ChatgptLoginBridge({
      ...env.chatgptLogin,
      callbackUrl: env.authCallbackUrl,
      additionalCallbackUrls: env.additionalAuthCallbackUrls,
      start: (params) => subscriptionAuth.start(params),
      get: (userId, id) => subscriptionAuth.get(userId, id),
      cancel: (userId, id) => subscriptionAuth.cancel(userId, id),
      verify: (credential, startedAt) =>
        chatgptIdentity.verifyFreshLogin(credential, startedAt),
      encrypt: (credential) => encryption.encryptText(credential),
      decrypt: (credential) => encryption.decryptText(credential),
      getSubjects: (userId) =>
        getLoginSubjects(userId, CHATGPT_IDENTITY_PROVIDER),
      attach: async (userId, identity, credential) => {
        const connection = await storage.connectCodexSubscription({
          userId,
          displayName: "ChatGPT",
          credential,
          capabilities: adapters.get("codex").capabilities,
        });
        initializeConnectionModels(connection);
        const updated = await authAdmin.updateUserById(userId, {
          user_metadata: {
            contact_email: identity.email,
            contact_email_verified: identity.emailVerified,
          },
        });
        if (updated.error) throw updated.error;
      },
    })
  : null;

const claudeIdentity = new ClaudeIdentityService();
const claudeLogin = env.claudeLogin
  ? new ClaudeLoginBridge({
      ...env.claudeLogin,
      callbackUrl: env.authCallbackUrl,
      additionalCallbackUrls: env.additionalAuthCallbackUrls,
      start: (params) => subscriptionAuth.start(params),
      get: (userId, id) => subscriptionAuth.get(userId, id),
      cancel: (userId, id) => subscriptionAuth.cancel(userId, id),
      submitCode: (userId, id, code) =>
        subscriptionAuth.submitCode(userId, id, code),
      verify: (credential) => claudeIdentity.verifyFreshLogin(credential),
      encrypt: (credential) => encryption.encryptText(credential),
      decrypt: (credential) => encryption.decryptText(credential),
      getSubjects: (userId) =>
        getLoginSubjects(userId, CLAUDE_IDENTITY_PROVIDER),
      attach: async (userId, identity, credential) => {
        const existing = await storage.listConnections(userId);
        if (
          !existing.some(
            (entry) =>
              entry.provider === "claude" &&
              entry.authMode === "subscription" &&
              entry.status === "connected",
          )
        ) {
          const connection = await storage.createConnection({
            userId,
            provider: "claude",
            authMode: "subscription",
            displayName: "Claude",
            credential,
            capabilities: adapters.get("claude").capabilities,
          });
          initializeConnectionModels(connection);
        }
        const updated = await authAdmin.updateUserById(userId, {
          user_metadata: {
            contact_email: identity.email,
            contact_email_verified: identity.emailVerified,
          },
        });
        if (updated.error) throw updated.error;
      },
    })
  : null;

const grokIdentity = new GrokIdentityService();
const nativeValidation = new NativeSubscriptionValidationService(processes, {
  codex: env.codexCommand,
  claude: env.claudeCommand,
  muse: env.museCommand,
});
const kimiValidation = new KimiSubscriptionValidationService();
const connectionValidation = new ConnectionValidationLogic(
  storage,
  credentials,
  {
    async validate(params) {
      if (params.provider === "grok") {
        await grokIdentity.verifyFreshLogin(params.credential);
      } else if (params.provider === "kimi") {
        await kimiValidation.validate(params);
      } else {
        await nativeValidation.validate(params);
      }
    },
  },
  validateApiKey,
);
const grokLogin = env.grokLogin
  ? new GrokLoginBridge({
      ...env.grokLogin,
      callbackUrl: env.authCallbackUrl,
      additionalCallbackUrls: env.additionalAuthCallbackUrls,
      start: (params) => subscriptionAuth.start(params),
      get: (userId, id) => subscriptionAuth.get(userId, id),
      cancel: (userId, id) => subscriptionAuth.cancel(userId, id),
      verify: (credential) => grokIdentity.verifyFreshLogin(credential),
      encrypt: (credential) => encryption.encryptText(credential),
      decrypt: (credential) => encryption.decryptText(credential),
      getSubjects: (userId) => getLoginSubjects(userId, GROK_IDENTITY_PROVIDER),
      attach: async (userId, identity, credential) => {
        const existing = await storage.listConnections(userId);
        if (
          !existing.some(
            (entry) =>
              entry.provider === "grok" &&
              entry.authMode === "subscription" &&
              entry.status === "connected",
          )
        ) {
          const connection = await storage.createConnection({
            userId,
            provider: "grok",
            authMode: "subscription",
            displayName: "Grok",
            credential,
            capabilities: adapters.get("grok").capabilities,
          });
          initializeConnectionModels(connection);
        }
        const updated = await authAdmin.updateUserById(userId, {
          user_metadata: {
            contact_email: identity.email,
            contact_email_verified: identity.emailVerified,
          },
        });
        if (updated.error) throw updated.error;
      },
    })
  : null;

function resolveAllowedOrigin(origin: string | undefined): string {
  if (env.allowedOrigins.length === 0) return "*";
  return origin && env.allowedOrigins.includes(origin)
    ? origin
    : env.allowedOrigins[0];
}

function isProvider(value: unknown): value is AiRuntimeProvider {
  return AI_RUNTIME_PROVIDERS.includes(value as AiRuntimeProvider);
}

async function listConnectionModelsForUser(params: {
  userId: string;
  connectionId: string;
  connection?: AiRuntimeConnection;
  modelIds?: string[];
}): Promise<Awaited<ReturnType<typeof modelCatalog.list>>> {
  return modelCatalogRefresh.list(params);
}

function initializeConnectionModels(connection?: AiRuntimeConnection): void {
  if (!connection) return;
  void modelCatalogRefresh
    .initializeConnection({
      userId: connection.userId,
      connectionId: connection.id,
    })
    .catch((error) => {
      console.error("Initial account model catalog discovery failed", {
        connectionId: connection.id,
        error,
      });
    });
}
let stopping = false;
const pendingRequests = new Set<Promise<void>>();

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  response.setHeader(
    "Access-Control-Allow-Origin",
    resolveAllowedOrigin(request.headers.origin),
  );
  response.setHeader("Vary", "Origin");
  if (stopping) {
    writeJson(
      response,
      503,
      { error: "Provider runtime is shutting down" },
      corsHeaders(),
    );
    return;
  }
  const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
  if (chatgptLogin && (await chatgptLogin.handle(request, response))) return;
  if (claudeLogin && (await claudeLogin.handle(request, response))) return;
  if (grokLogin && (await grokLogin.handle(request, response))) return;
  if (request.method === "OPTIONS") {
    response.writeHead(204, corsHeaders());
    response.end();
    return;
  }
  if (request.method === "GET" && url.pathname === "/health") {
    writeJson(
      response,
      200,
      {
        ok: true,
        service: "provider-runtime",
        providers: adapters.list().map((adapter) => adapter.provider),
        executionCapacity: executionCapacity.snapshot(),
      },
      corsHeaders(),
    );
    return;
  }

  try {
    const auth = await authenticateRuntimeRequest({
      bearerToken: getBearerToken(request),
      serviceToken: header(request, "x-provider-runtime-token"),
      serviceUserId: header(request, "x-memex-user-id"),
      expectedServiceToken: env.internalServiceToken,
      authOrigin: env.authOrigin,
      publishableKey: env.publishableKey,
      publicOrigin: env.publicOrigin,
    });

    if (request.method === "GET" && url.pathname === "/connections") {
      if (!isDemoUserId(auth.userId)) {
        await chatgptLogin?.claimForUser(auth.userId);
        await claudeLogin?.claimForUser(auth.userId);
        await grokLogin?.claimForUser(auth.userId);
      }
      writeJson(
        response,
        200,
        { connections: await connections.list(auth.userId) },
        corsHeaders(),
      );
      return;
    }

    // Even GET routes such as task selection can trigger model discovery.
    assertUserCanWrite(auth.userId);

    if (request.method === "POST" && url.pathname === "/connections/api-key") {
      const body = await readJsonBody<{
        provider?: unknown;
        apiKey?: string;
        label?: string;
        billingCredential?: OpenRouterBillingCredential;
      }>(request);
      if (!isProvider(body.provider) || !body.apiKey?.trim()) {
        throw new Error("provider and apiKey are required");
      }
      // Only billing can supply the independently encrypted billing copy.
      if (body.provider === "openrouter" && !auth.isServiceAuthenticated) {
        writeJson(
          response,
          403,
          {
            error: "Manage the OpenRouter key through account settings",
          },
          corsHeaders(),
        );
        return;
      }
      const { connection, created } = await connections.connectApiKey({
        userId: auth.userId,
        provider: body.provider,
        apiKey: body.apiKey.trim(),
        label: body.label,
        billingCredential: body.billingCredential,
      });
      writeJson(response, created ? 201 : 200, { connection }, corsHeaders());
      return;
    }

    if (
      request.method === "POST" &&
      url.pathname === "/connections/subscription/start"
    ) {
      const body = await readJsonBody<{
        provider?: unknown;
        label?: string;
      }>(request);
      if (!isProvider(body.provider)) throw new Error("provider is required");
      if (!aiRuntimeProviderSupportsSubscription(body.provider)) {
        throw new Error(`${body.provider} does not support subscription login`);
      }
      const ceremony = await subscriptionAuth.start({
        userId: auth.userId,
        provider: body.provider,
        displayName: body.label?.trim() || `${body.provider} subscription`,
      });
      writeJson(response, 202, { ceremony }, corsHeaders());
      return;
    }

    const subscriptionMatch = url.pathname.match(
      /^\/connections\/subscription\/([^/]+)$/,
    );
    if (request.method === "GET" && subscriptionMatch) {
      const ceremonyId = decodeURIComponent(subscriptionMatch[1]);
      const ceremony = subscriptionAuth.get(auth.userId, ceremonyId);
      initializeConnectionModels(ceremony.connection);
      if (!wantsNdjson(request)) {
        writeJson(response, 200, { ceremony }, corsHeaders());
        return;
      }
      response.writeHead(200, {
        ...corsHeaders(),
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-cache, no-transform",
      });
      response.write(encodeNdjson(ceremony));
      if (isTerminalCeremony(ceremony)) {
        response.end();
        return;
      }
      const unsubscribe = subscriptionAuth.subscribe(
        auth.userId,
        ceremonyId,
        (updated) => {
          initializeConnectionModels(updated.connection);
          response.write(encodeNdjson(updated));
          if (isTerminalCeremony(updated)) {
            unsubscribe();
            response.end();
          }
        },
      );
      response.once("close", unsubscribe);
      return;
    }

    const subscriptionCodeMatch = url.pathname.match(
      /^\/connections\/subscription\/([^/]+)\/code$/,
    );
    if (request.method === "POST" && subscriptionCodeMatch) {
      const body = await readJsonBody<{ code?: unknown }>(request);
      if (typeof body.code !== "string") {
        throw new Error("Claude authorization code is required");
      }
      subscriptionAuth.submitCode(
        auth.userId,
        decodeURIComponent(subscriptionCodeMatch[1]),
        body.code,
      );
      writeJson(response, 200, { submitted: true }, corsHeaders());
      return;
    }

    const subscriptionCancelMatch = url.pathname.match(
      /^\/connections\/subscription\/([^/]+)\/cancel$/,
    );
    if (request.method === "POST" && subscriptionCancelMatch) {
      const cancelled = subscriptionAuth.cancel(
        auth.userId,
        decodeURIComponent(subscriptionCancelMatch[1]),
      );
      writeJson(
        response,
        cancelled ? 200 : 409,
        cancelled
          ? { cancelled }
          : { error: "Subscription login is saving credentials" },
        corsHeaders(),
      );
      return;
    }

    const connectionValidateMatch = url.pathname.match(
      /^\/connections\/([^/]+)\/validate$/,
    );
    if (request.method === "POST" && connectionValidateMatch) {
      const connectionId = decodeURIComponent(connectionValidateMatch[1]);
      const connection = await connectionValidation.validate(
        auth.userId,
        connectionId,
      );
      writeJson(response, 200, { connection }, corsHeaders());
      return;
    }

    const connectionModelsMatch = url.pathname.match(
      /^\/connections\/([^/]+)\/models$/,
    );
    if (request.method === "GET" && connectionModelsMatch) {
      const connectionId = decodeURIComponent(connectionModelsMatch[1]);
      const models = await listConnectionModelsForUser({
        userId: auth.userId,
        connectionId,
      });
      writeJson(response, 200, { models }, corsHeaders());
      return;
    }

    const connectionModelsRefreshMatch = url.pathname.match(
      /^\/connections\/([^/]+)\/models\/refresh$/,
    );
    if (request.method === "POST" && connectionModelsRefreshMatch) {
      const models = await modelCatalogRefresh.refresh({
        userId: auth.userId,
        connectionId: decodeURIComponent(connectionModelsRefreshMatch[1]),
      });
      writeJson(response, 200, { models }, corsHeaders());
      return;
    }

    const connectionMatch = url.pathname.match(/^\/connections\/([^/]+)$/);
    if (request.method === "DELETE" && connectionMatch) {
      await connections.revoke(
        auth.userId,
        decodeURIComponent(connectionMatch[1]),
      );
      writeJson(response, 200, { revoked: true }, corsHeaders());
      return;
    }
    if (request.method === "GET" && connectionMatch) {
      const connection = await connections.get(
        auth.userId,
        decodeURIComponent(connectionMatch[1]),
      );
      writeJson(response, 200, { connection }, corsHeaders());
      return;
    }

    const selectionMatch = url.pathname.match(
      /^\/preferences\/([^/]+)\/selection$/,
    );
    if (request.method === "GET" && selectionMatch) {
      const taskKind = decodeURIComponent(selectionMatch[1]);
      if (!isTaskKind(taskKind)) throw new Error("Invalid task kind");
      const selection = await taskSelection.resolve({
        userId: auth.userId,
        taskKind,
        requestedConnectionId:
          url.searchParams.get("connectionId") ?? undefined,
        requestedModel: url.searchParams.get("modelId") ?? undefined,
      });
      writeJson(response, 200, { selection }, corsHeaders());
      return;
    }

    const preferenceMatch = url.pathname.match(/^\/preferences\/([^/]+)$/);
    if (preferenceMatch) {
      const taskKind = decodeURIComponent(preferenceMatch[1]);
      if (!isTaskKind(taskKind)) throw new Error("Invalid task kind");
      if (request.method === "GET") {
        const preference = await taskPreferences.get({
          userId: auth.userId,
          taskKind,
        });
        writeJson(response, 200, { preference }, corsHeaders());
        return;
      }
      if (request.method === "PUT") {
        const body = await readJsonBody<{
          connectionId?: string | null;
          modelId?: string | null;
          betaEnabled?: boolean;
        }>(request);
        const preference = await taskPreferences.put({
          userId: auth.userId,
          taskKind,
          body,
        });
        writeJson(response, 200, { preference }, corsHeaders());
        return;
      }
    }

    if (request.method === "POST" && url.pathname === "/executions") {
      const body =
        await readJsonBody<Partial<AiExecutionStartRequest>>(request);
      if (!body.taskKind || !isTaskKind(body.taskKind)) {
        throw new Error("A valid taskKind is required");
      }
      const execution = await executionRequests.create({
        userId: auth.userId,
        taskKind: body.taskKind,
        body,
      });
      writeJson(response, 202, { execution }, corsHeaders());
      return;
    }

    const streamMatch = url.pathname.match(/^\/executions\/([^/]+)\/stream$/);
    if (request.method === "GET" && streamMatch) {
      await streamExecution({
        executionRequests,
        eventPublisher,
        storage,
        request,
        response,
        userId: auth.userId,
        executionId: decodeURIComponent(streamMatch[1]),
        after: Math.max(0, Number(url.searchParams.get("after") ?? 0) || 0),
      });
      return;
    }

    const approvalMatch = url.pathname.match(
      /^\/executions\/([^/]+)\/approvals\/([^/]+)\/decision$/,
    );
    if (request.method === "POST" && approvalMatch) {
      const body = await readJsonBody<{
        decision?: "approved" | "rejected";
      }>(request);
      if (body.decision !== "approved" && body.decision !== "rejected") {
        throw new Error("A valid approval decision is required");
      }
      await executionCoordinator.approve(
        auth.userId,
        decodeURIComponent(approvalMatch[1]),
        {
          approvalId: decodeURIComponent(approvalMatch[2]),
          decision: body.decision,
          decidedByUserId: auth.userId,
          decidedAt: new Date().toISOString(),
        },
      );
      writeJson(response, 202, { accepted: true }, corsHeaders());
      return;
    }

    const cancelMatch = url.pathname.match(/^\/executions\/([^/]+)\/cancel$/);
    if (request.method === "POST" && cancelMatch) {
      await executionCoordinator.cancel(
        auth.userId,
        decodeURIComponent(cancelMatch[1]),
      );
      writeJson(response, 202, { accepted: true }, corsHeaders());
      return;
    }

    const steerMatch = url.pathname.match(/^\/executions\/([^/]+)\/steer$/);
    if (request.method === "POST" && steerMatch) {
      const body = await readJsonBody<{ text?: string }>(request);
      const text = body.text?.trim();
      if (!text) throw new Error("Steering text is required");
      await executionCoordinator.steer(
        auth.userId,
        decodeURIComponent(steerMatch[1]),
        text,
      );
      writeJson(response, 202, { accepted: true }, corsHeaders());
      return;
    }

    const executionMatch = url.pathname.match(/^\/executions\/([^/]+)$/);
    if (request.method === "GET" && executionMatch) {
      const execution = await executionRequests.getExecution(
        auth.userId,
        decodeURIComponent(executionMatch[1]),
      );
      writeJson(response, 200, { execution }, corsHeaders());
      return;
    }

    writeJson(response, 404, { error: "Not found" }, corsHeaders());
  } catch (error) {
    if (error instanceof ReadOnlyDemoAccountError) {
      writeJson(
        response,
        error.httpStatus,
        { error: error.message, code: error.errorCode },
        corsHeaders(),
      );
      return;
    }
    if (error instanceof AuthServiceUnavailableError) {
      writeJson(
        response,
        503,
        { error: error.message, code: "auth_service_unavailable" },
        corsHeaders(),
      );
      return;
    }
    if (error instanceof ModelCatalogPendingError) {
      writeJson(
        response,
        503,
        { error: error.message, code: "model_catalog_refreshing" },
        {
          ...corsHeaders(),
          "Retry-After": "30",
        },
      );
      return;
    }
    if (error instanceof AiConnectionUnavailableError) {
      writeJson(
        response,
        400,
        {
          error: error.message,
          code: error.code,
          provider: error.provider,
          connectionId: error.connectionId,
        },
        corsHeaders(),
      );
      return;
    }
    if (error instanceof ExecutionCapacityError) {
      writeJson(
        response,
        429,
        { error: error.message, code: "execution_capacity_full" },
        {
          ...corsHeaders(),
          "Retry-After": String(error.retryAfterSeconds),
        },
      );
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    const status = /bearer token|service token/i.test(message) ? 401 : 400;
    writeJson(response, status, { error: message }, corsHeaders());
  }
}

function isHealthRequest(request: IncomingMessage): boolean {
  if (request.method !== "GET") return false;
  try {
    const url = new URL(
      request.url ?? "/",
      `http://${request.headers.host ?? "127.0.0.1"}`,
    );
    return url.pathname === "/health";
  } catch {
    return false;
  }
}

let shutdownPromise: Promise<void> | null = null;

const idleSleep = createIdleSleepController({
  idleMinutes: env.idleSleepMinutes,
  isBusy: () =>
    executionCoordinator.hasActiveExecutions() ||
    processes.hasActiveProcesses() ||
    subscriptionAuth.hasActiveCeremonies() ||
    credentials.hasActiveRefreshes() ||
    subscriptionKeepAlive.hasActiveWork() ||
    modelCatalogRefresh.hasActiveWork(),
  onIdle: ({ idleMinutes }) => {
    console.warn(
      `[provider-runtime] idle exit ${JSON.stringify({
        idleMinutes,
        reason: "idle-timeout",
      })}`,
    );
    void shutdown().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  },
});

const server = createServer((request, response) => {
  let endActivity = isHealthRequest(request) ? null : idleSleep.beginActive();
  let handlerSettled = false;
  let responseEnded = false;
  const releaseIfDone = () => {
    if (handlerSettled && responseEnded) {
      endActivity?.();
      endActivity = null;
    }
  };
  if (endActivity) {
    const onResponseDone = () => {
      responseEnded = true;
      releaseIfDone();
    };
    response.once("finish", onResponseDone);
    response.once("close", onResponseDone);
  }

  const pending = handleRequest(request, response)
    .catch(() => {
      response.destroy();
    })
    .finally(() => {
      handlerSettled = true;
      if (response.writableEnded || response.destroyed) {
        responseEnded = true;
      }
      releaseIfDone();
    });
  pendingRequests.add(pending);
  void pending.finally(() => pendingRequests.delete(pending));
});

async function shutdown(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  stopping = true;
  idleSleep.stop();
  shutdownPromise = (async () => {
    const serverClosed = server.listening
      ? new Promise<void>((resolve) => {
          server.close(() => resolve());
        })
      : Promise.resolve();
    modelCatalogRefresh.stop();
    subscriptionKeepAlive.stop();
    subscriptionAuth.shutdown();
    credentials.shutdown();
    await processes.shutdown();
    await Promise.allSettled([
      executionCoordinator.shutdown(),
      ...pendingRequests,
    ]);
    server.closeIdleConnections?.();
    server.closeAllConnections();
    await serverClosed;
  })();
  return shutdownPromise;
}

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void shutdown().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}

listenServerWithSocketActivation(
  server,
  {
    port: env.port,
    env: process.env,
    pid: process.pid,
  },
  (target) => {
    console.warn(
      target.kind === "fd"
        ? `provider-runtime listening on fd ${target.fd}`
        : `provider-runtime listening on :${target.port}`,
    );
    subscriptionKeepAlive.start();
    idleSleep.start();
  },
);
