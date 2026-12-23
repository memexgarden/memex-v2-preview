import { expect, onTestFinished } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { AiExecution } from "@app/common/features/ai-runtime/services/types";
import type {
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import type {
  CommonDatabase,
  CommonDatabaseClient,
} from "@app/common/features/core/database/database-client-types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { lazyBackgroundModule } from "@/features/core/live/background-worker/lazy-module";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import {
  createRpcClient,
  createRpcServer,
  isAbortError,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createWebExtensionRpcServerListener } from "@/features/web-extension-rpc/utils/transports/web-extension-server";
import { AiRuntimeClientService } from "../services/ai-runtime-client-service";
import type { AiRuntimeSubscriptionCeremony } from "../services/types";
import { AiExecutionsBackgroundLogic } from "./ai-executions-background-logic";
import type { AiExecutionsBackgroundRemoteInterface } from "./types";

const LOCAL_TEST_API_URL = "http://127.0.0.1:54321";
export const LOCAL_PROVIDER_RUNTIME_URL = "http://127.0.0.1:18084";

// Real captured IDs from server/services/railway/provider-runtime/src/features/provider-execution/utils/__fixtures__/citation-repair-capture.json.
export const CAPTURED_EXECUTION_ID = "3bc0bac7-ff27-421b-8e87-7e9e81bcaa25";
export const CAPTURED_USER_ID = "7f762a88-88b2-443a-8e35-ec70faf3d39c";
export const CAPTURED_CONNECTION_ID = "6355afcd-9a8f-4c6b-b346-57ce4c2a7f36";
export const CAPTURED_MODEL_ID = "deepseek/deepseek-v4-flash";
export const CAPTURED_CEREMONY_ID = "20581c5e-2325-4273-9cc1-b65736f03ba7";

let dbClientSeq = 0;

export function trackAbortListeners(signal: AbortSignal): {
  activeCount: () => number;
  totalAdded: () => number;
} {
  const originalAdd = signal.addEventListener.bind(signal);
  const originalRemove = signal.removeEventListener.bind(signal);
  const active = new Map<
    EventListenerOrEventListenerObject,
    { wrapped: EventListener; release: () => void }
  >();
  let totalAdded = 0;

  signal.addEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) => {
    if (!listener) {
      return;
    }
    if (type !== "abort") {
      return originalAdd(type, listener, options);
    }
    const opts = typeof options === "object" && options !== null ? options : {};
    if (opts.signal?.aborted) {
      return;
    }
    totalAdded += 1;
    const release = () => {
      if (!active.has(listener)) return;
      active.delete(listener);
      opts.signal?.removeEventListener("abort", release);
    };
    const wrapped: EventListener = (event) => {
      if (opts.once) {
        release();
      }
      if (typeof listener === "function") {
        listener.call(signal, event);
      } else {
        listener.handleEvent(event);
      }
    };
    active.set(listener, { wrapped, release });
    if (opts.signal) {
      opts.signal.addEventListener("abort", release, { once: true });
    }
    return originalAdd(type, wrapped, options);
  }) as typeof signal.addEventListener;

  signal.removeEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) => {
    if (!listener) {
      return;
    }
    if (type === "abort") {
      const entry = active.get(listener);
      entry?.release();
      return originalRemove(type, entry?.wrapped ?? listener, options);
    }
    return originalRemove(type, listener, options);
  }) as typeof signal.removeEventListener;

  return {
    activeCount: () => active.size,
    totalAdded: () => totalAdded,
  };
}

function makePendingFetch() {
  const calls: Array<{
    url: string;
    method: string;
    signal: AbortSignal | null | undefined;
    resolve: (response: Response) => void;
    reject: (error: unknown) => void;
  }> = [];

  const fetchImpl: typeof fetch = (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const signal = init?.signal;
    const deferred = Promise.withResolvers<Response>();
    const onAbort = () => {
      deferred.reject(
        signal?.reason ??
          new DOMException("The operation was aborted.", "AbortError"),
      );
    };
    if (signal?.aborted) {
      onAbort();
    } else {
      signal?.addEventListener("abort", onAbort, { once: true });
    }
    const call = {
      url,
      method,
      signal,
      resolve: (response: Response) => {
        signal?.removeEventListener("abort", onAbort);
        deferred.resolve(response);
      },
      reject: (error: unknown) => {
        signal?.removeEventListener("abort", onAbort);
        deferred.reject(error);
      },
    };
    calls.push(call);
    return deferred.promise;
  };

  return { fetchImpl, calls };
}

export async function waitFor(
  predicate: () => boolean,
  label: string,
): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

export async function expectAbort(promise: Promise<unknown>): Promise<void> {
  const error = await promise.then(
    () => {
      throw new Error("Expected promise to reject with AbortError");
    },
    (reason: unknown) => reason,
  );
  expect(isAbortError(error)).toBe(true);
}

export function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function sampleCapabilities(): AiRuntimeConnection["capabilities"] {
  return {
    version: 1,
    provider: "openrouter",
    runtimeVersion: "1.0.0",
    adapterVersion: "1.0.0",
    capturedAt: "2026-12-08T00:00:00.000Z",
    supportedAuthModes: ["api_key"],
    sessionStateMode: "stateless",
    supportsSessionResume: false,
    supportsSteering: false,
    cancellationMode: "immediate",
    approvalMode: "unsupported",
    supportsMcp: false,
    supportsRemoteMcp: false,
    supportsLocalMcp: false,
    supportsNativeWeb: false,
    supportsShell: false,
    supportsFilesystem: false,
    supportsStructuredOutput: true,
  };
}

export function sampleConnection(): AiRuntimeConnection {
  return {
    id: CAPTURED_CONNECTION_ID,
    userId: CAPTURED_USER_ID,
    provider: "openrouter",
    authMode: "api_key",
    status: "connected",
    account: {},
    capabilities: sampleCapabilities(),
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
  };
}

export function sampleModel(): AiRuntimeModel {
  return {
    id: CAPTURED_MODEL_ID,
    name: "DeepSeek V4 Flash",
    provider: "openrouter",
    isDefault: true,
  };
}

export function sampleCeremony(
  status: AiRuntimeSubscriptionCeremony["status"] = "waiting_for_user",
): AiRuntimeSubscriptionCeremony {
  return {
    id: CAPTURED_CEREMONY_ID,
    provider: "claude",
    status,
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
  };
}

export function sampleExecutionRequest(): AiExecution["request"] {
  return {
    version: 1,
    executionId: CAPTURED_EXECUTION_ID,
    userId: CAPTURED_USER_ID,
    connectionId: CAPTURED_CONNECTION_ID,
    taskKind: "chat",
    input: {
      type: "text",
      text: "Summarize the key ideas of this page in a clear and concise bullet list.",
    },
    instructionProfile: {
      id: "agent-chat",
      version: "1",
      instructions: "Summarize the page.",
    },
    sourcePackets: [],
    workspace: { files: [] },
    toolPolicy: { approval: "writes_and_external" },
    mcpPolicy: { memexGatewayEnabled: true, servers: [] },
    resultContract: { type: "text" },
  };
}

export function sampleExecution(
  status: AiExecution["status"] = "running",
): AiExecution {
  return {
    id: CAPTURED_EXECUTION_ID,
    userId: CAPTURED_USER_ID,
    connectionId: CAPTURED_CONNECTION_ID,
    provider: "openrouter",
    taskKind: "chat",
    status,
    request: sampleExecutionRequest(),
    capabilities: sampleCapabilities(),
    lastEventSequence: 0,
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
  };
}

export function setupLazyRpcHarness(options?: {
  fetchImpl?: typeof fetch;
  getAccessToken?: () => Promise<string | undefined>;
}) {
  const pending = makePendingFetch();
  const fetchImpl = options?.fetchImpl ?? pending.fetchImpl;
  const getAccessToken =
    options?.getAccessToken ?? (async () => "test-access-token");

  const transport = new DirectRpcTransport();
  const unexpectedDbFetch: typeof fetch = () =>
    Promise.reject(new Error("Unexpected Supabase network request"));
  const db: CommonDatabaseClient = createClient<CommonDatabase>(
    LOCAL_TEST_API_URL,
    "local-anon-key",
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: `ai-executions-rpc-cancel-${++dbClientSeq}`,
      },
      global: { fetch: unexpectedDbFetch },
    },
  );
  const webExtAPIs = setupMockChrome({
    tabId: 1,
    baseUrl: LOCAL_TEST_API_URL,
  });
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
  };
  const services = setupBackgroundTestServices({
    webExtAPIs,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => LOCAL_TEST_API_URL,
    getFunctionsUrl: () => LOCAL_TEST_API_URL,
    ...rpc,
  });
  const aiRuntime = new AiRuntimeClientService({
    baseUrl: LOCAL_PROVIDER_RUNTIME_URL,
    getAccessToken,
    fetch: fetchImpl,
  });
  services.aiRuntime = aiRuntime;

  const logic = new AiExecutionsBackgroundLogic({
    webExtAPIs,
    services,
    storage: setupStorage({ database: createDatabaseService(db) }),
    ...rpc,
  });
  const logicSignal = (logic as unknown as { signal: AbortSignal }).signal;
  const logicSignalTracker = trackAbortListeners(logicSignal);

  const lazy = lazyBackgroundModule(services.errorHandling, async () => logic, {
    resolveTaskSelection: "call",
    listConnections: "call",
    listConnectionModels: "call",
    refreshConnectionModels: "call",
    createApiKeyConnection: "call",
    startSubscription: "call",
    getSubscription: "call",
    streamSubscription: "stream",
    cancelSubscription: "call",
    submitSubscriptionCode: "call",
    validateConnection: "call",
    deleteConnection: "call",
    getTaskPreference: "call",
    updateTaskPreference: "call",
    startExecution: "call",
    getExecution: "call",
    streamExecution: "stream",
    decideApproval: "call",
    steerExecution: "call",
    cancelExecution: "call",
  });

  const unregisterServer = createRpcServer(transport, {
    aiExecutions: lazy.module,
  });
  const rpcClient = createRpcClient<{
    aiExecutions: AiExecutionsBackgroundRemoteInterface;
  }>(transport);
  const portListener = createWebExtensionRpcServerListener({
    portNamePrefix: "rpc",
    registry: transport.registry,
    trace: () => undefined,
  });

  onTestFinished(async () => {
    unregisterServer();
    transport.destroy();
    await lazy.module.cleanup();
  });

  function sendViaPort(methodName: string, args: unknown[] = []) {
    let onMessage: ((msg: unknown) => void) | undefined;
    const disconnectListeners = new Set<() => void>();
    const posted: unknown[] = [];

    portListener({
      name: "rpc-test",
      sender: { tab: { id: 7 } },
      onMessage: {
        addListener: (handler: (msg: unknown) => void) => {
          onMessage = handler;
        },
      },
      onDisconnect: {
        addListener: (handler: () => void) => {
          disconnectListeners.add(handler);
        },
        removeListener: (handler: () => void) => {
          disconnectListeners.delete(handler);
        },
      },
      postMessage: (message: unknown) => {
        posted.push(message);
      },
    } as never);

    onMessage?.({
      type: "RPC_REQUEST",
      id: `req-${methodName}`,
      moduleName: "aiExecutions",
      methodName,
      args,
    });

    return {
      posted,
      disconnect: () => {
        for (const handler of Array.from(disconnectListeners)) {
          handler();
        }
      },
    };
  }

  return {
    aiRuntime,
    logic,
    lazy,
    rpcClient,
    calls: pending.calls,
    logicSignalTracker,
    sendViaPort,
  };
}
