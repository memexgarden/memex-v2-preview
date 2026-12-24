// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type {
  CommonDatabase,
  CommonDatabaseClient,
} from "@app/common/features/core/database/database-client-types";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { SearchChunkContext } from "@app/common/features/cloud-functions/services/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { AgentChatBackgroundLogic } from "@/features/ai-chat/logic/agent-chat-background-logic";
import type { AgentChatBackgroundRemoteInterface } from "@/features/ai-chat/logic/types";
import { AgentChatPreferencesStorage } from "@/features/ai-chat/storage/agent-chat-preferences-storage";
import { ThreadHistoryPlugin } from "@/features/ai-chat/ui/thread-history-plugin";
import { createPageInteractionsBackground } from "@/features/core/live/create-page-interactions-background";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import {
  createRpcClient,
  createRpcServer,
  isAbortError,
} from "./web-extension-rpc";
import { DirectRpcTransport } from "./transports/direct";
import { WebExtensionRpcTransport } from "./transports/web-extension";

const LOCAL_TEST_API_URL = "http://127.0.0.1:54321";

// Real seeded rows from server/database/seed/landing-demo-{web,pdf}-summary.sql.
function seedFixture(
  entityId: string,
  titleId: string,
  quote: string,
  extra?: { id: string; metadata: Record<string, unknown> },
) {
  const metadata = { color: 1, index: 0, quote, selector_type: "title" };
  const expectedContext: SearchChunkContext = {
    matchedSourceContentId: titleId,
    chunks: [{ id: titleId, index: 0, type: "title", text: quote, metadata }],
  };
  return {
    entityId,
    relationshipRows: extra
      ? [{ source_id: titleId }, { source_id: extra.id }]
      : [{ source_id: titleId }],
    selectorRows: [
      ...(extra
        ? [{ id: extra.id, user_id: null, metadata: extra.metadata }]
        : []),
      { id: titleId, user_id: null, metadata },
    ],
    expectedContext,
  };
}

const WEB = seedFixture(
  "2e662ff2-5b94-5e7c-b3c7-9e7823d2cd49",
  "0708c211-06f0-5620-8f9a-7c816f94e620",
  "Meditations On Moloch",
  {
    id: "fc80c094-f38c-5075-a5f2-6fab0a435c67",
    metadata: {
      color: 1,
      index: 1,
      quote: "14811 words",
      position: 0,
      element_type: "paragraph",
      selector_type: "text_chunk",
    },
  },
);
const PDF = seedFixture(
  "0f31ca5d-9734-5273-ac4a-090d208e45dd",
  "a36ac5e3-94cf-5ea0-bd81-4a981c6299a2",
  "Attention Is All You Need",
);

interface CapturedRequest {
  table:
    | "content_entities_relationships"
    | "content_entities"
    | "get_accessible_chat_thread_with_references"
    | "list_chat_thread_history";
  url: URL;
  body: string | undefined;
  signal: AbortSignal | undefined;
  respondJson: (rows: unknown[]) => void;
}

async function expectAbort(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("Expected promise to reject with AbortError");
    },
    (reason: unknown) => reason,
  );
  expect(isAbortError(error)).toBe(true);
}

function createControlledPostgrestFetch() {
  const requests: CapturedRequest[] = [];
  let cursor = 0;
  let waiter: ((request: CapturedRequest) => void) | undefined;

  const nextRequest = (): Promise<CapturedRequest> => {
    const existing = requests[cursor];
    if (existing) {
      cursor += 1;
      return Promise.resolve(existing);
    }
    if (waiter) throw new Error("Expected sequential nextRequest() calls");
    const { promise, resolve } = Promise.withResolvers<CapturedRequest>();
    waiter = resolve;
    return promise;
  };

  const controlledFetch: typeof fetch = (input, init) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : "url" in input
          ? input.url
          : input.href;
    const url = new URL(rawUrl);
    const table = url.pathname.split("/").pop();
    if (
      table !== "content_entities_relationships" &&
      table !== "content_entities" &&
      table !== "get_accessible_chat_thread_with_references" &&
      table !== "list_chat_thread_history"
    ) {
      return Promise.reject(
        new Error(`Unexpected PostgREST endpoint: ${url.pathname}`),
      );
    }
    const body = typeof init?.body === "string" ? init.body : undefined;
    const signal =
      init?.signal ??
      (typeof input === "object" && "signal" in input
        ? input.signal
        : undefined) ??
      undefined;
    const { promise, resolve, reject } = Promise.withResolvers<Response>();
    const onAbort = () =>
      reject(new DOMException("The operation was aborted.", "AbortError"));

    const captured: CapturedRequest = {
      table,
      url,
      body,
      signal,
      respondJson: (rows) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(
          new Response(JSON.stringify(rows), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      },
    };

    requests.push(captured);
    if (waiter) {
      const wake = waiter;
      waiter = undefined;
      cursor += 1;
      wake(captured);
    }
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    return promise;
  };

  return { fetch: controlledFetch, requests, nextRequest };
}

type EventBus<TArgs extends unknown[]> = {
  addListener: (fn: (...args: TArgs) => void) => void;
  removeListener: (fn: (...args: TArgs) => void) => void;
  emit: (...args: TArgs) => void;
};

function createEventBus<TArgs extends unknown[]>(): EventBus<TArgs> {
  const fns = new Set<(...args: TArgs) => void>();
  return {
    addListener: (fn) => void fns.add(fn),
    removeListener: (fn) => void fns.delete(fn),
    emit: (...args) => {
      for (const fn of Array.from(fns)) fn(...args);
    },
  };
}

interface PairedPort {
  name: string;
  sender: undefined;
  onMessage: EventBus<[unknown, PairedPort]>;
  onDisconnect: EventBus<[PairedPort]>;
  postMessage: (message: unknown) => void;
  disconnect: () => void;
}

function installPairedChromeRuntime() {
  const onConnect = createEventBus<[PairedPort]>();
  const onMessage = createEventBus<[unknown, unknown, unknown]>();
  const postedRequests: unknown[] = [];
  const state = { postedRequests, connectCount: 0, clientDisconnectCount: 0 };

  const runtime = {
    lastError: undefined,
    onConnect,
    onMessage,
    sendMessage: () => Promise.resolve(undefined),
    connect(_extensionId: undefined, { name }: { name: string }): PairedPort {
      state.connectCount += 1;
      let disconnected = false;

      const makeEnd = (
        getPeer: () => PairedPort,
        isClient: boolean,
      ): PairedPort => ({
        name,
        sender: undefined,
        onMessage: createEventBus<[unknown, PairedPort]>(),
        onDisconnect: createEventBus<[PairedPort]>(),
        postMessage(message) {
          if (disconnected) {
            throw new Error("Attempting to use a disconnected port object");
          }
          const cloned: unknown = structuredClone(message);
          if (isClient) postedRequests.push(cloned);
          queueMicrotask(() => {
            if (!disconnected) {
              getPeer().onMessage.emit(cloned, getPeer());
            }
          });
        },
        disconnect() {
          if (disconnected) return;
          disconnected = true;
          if (isClient) state.clientDisconnectCount += 1;
          getPeer().onDisconnect.emit(getPeer());
        },
      });

      const serverPort = makeEnd(() => clientPort, false);
      const clientPort = makeEnd(() => serverPort, true);
      onConnect.emit(serverPort);
      return clientPort;
    },
  };

  vi.stubGlobal("chrome", { runtime });
  return state;
}

let dbClientSeq = 0;

function setupHarness(mode: "direct" | "extension" = "direct") {
  const isExt = mode === "extension";
  const chromePorts = isExt ? installPairedChromeRuntime() : undefined;
  const server = isExt
    ? new WebExtensionRpcTransport({ defaultTimeoutMs: 0 })
    : new DirectRpcTransport();
  const client = isExt
    ? new WebExtensionRpcTransport({ defaultTimeoutMs: 0 })
    : server;
  const postgrest = createControlledPostgrestFetch();
  const db: CommonDatabaseClient = createClient<CommonDatabase>(
    LOCAL_TEST_API_URL,
    "local-anon-key",
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: `rpc-cancellation-${++dbClientSeq}`,
      },
      global: { fetch: postgrest.fetch },
    },
  );
  const webExtAPIs = setupMockChrome({
    tabId: 1,
    baseUrl: LOCAL_TEST_API_URL,
  });
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(server),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(server),
  };
  const services = setupBackgroundTestServices({
    webExtAPIs,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => LOCAL_TEST_API_URL,
    getFunctionsUrl: () => LOCAL_TEST_API_URL,
    ...rpc,
  });
  const deps = {
    webExtAPIs,
    services,
    storage: setupStorage({ database: createDatabaseService(db) }),
    ...rpc,
  };
  const pageInteractions = createPageInteractionsBackground({
    ...deps,
    annotationBackups: new GlobalUIStorage({
      storage: webExtAPIs.storage.local,
      locks: navigator.locks,
    }),
  });
  const aiChat = new AgentChatBackgroundLogic({
    ...deps,
    preferencesStorage: new AgentChatPreferencesStorage({
      storage: webExtAPIs.storage.local,
    }),
  });
  const unregisterServer = createRpcServer(server, {
    pageInteractions,
    aiChat,
  });
  const rpcClient = createRpcClient<{
    pageInteractions: PageInteractionsBackgroundRemoteInterface;
    aiChat: AgentChatBackgroundRemoteInterface;
    errorHandling: ErrorHandlingBackgroundRemoteInterface;
  }>(client);

  onTestFinished(async () => {
    try {
      unregisterServer();
      client.destroy();
      if (server !== client) server.destroy();
      await pageInteractions.cleanup();
      await aiChat.cleanup();
    } finally {
      if (isExt) vi.unstubAllGlobals();
    }
  });

  const call = (contentEntityId: string, signal?: AbortSignal) =>
    signal
      ? rpcClient.pageInteractions.getPreferredSummaryChunkContext(
          { contentEntityId },
          { signal },
        )
      : rpcClient.pageInteractions.getPreferredSummaryChunkContext({
          contentEntityId,
        });

  const { auth } = services;
  return { auth, postgrest, pageInteractions, rpcClient, call, chromePorts };
}

function expectRelationshipRead(req: CapturedRequest, entityId: string) {
  expect(req.table).toBe("content_entities_relationships");
  expect(req.url.searchParams.get("target_id")).toBe(`eq.${entityId}`);
  expect(req.signal?.aborted).toBe(false);
}

async function advanceToSelectorRead(
  postgrest: ReturnType<typeof createControlledPostgrestFetch>,
  seed: ReturnType<typeof seedFixture>,
) {
  const rel = await postgrest.nextRequest();
  expectRelationshipRead(rel, seed.entityId);
  rel.respondJson(seed.relationshipRows);

  const sel = await postgrest.nextRequest();
  expect(sel.table).toBe("content_entities");
  expect(sel.url.searchParams.get("type")).toBe("eq.selector");
  expect(sel.signal?.aborted).toBe(false);
  return sel;
}

describe("RPC and Storage cancellation for getPreferredSummaryChunkContext", () => {
  it("aborts the first PostgREST read and skips the selector lookup", async () => {
    const { postgrest, call } = setupHarness();
    const controller = new AbortController();
    const callPromise = call(WEB.entityId, controller.signal);

    const rel = await postgrest.nextRequest();
    expectRelationshipRead(rel, WEB.entityId);

    controller.abort();

    expect(rel.signal?.aborted).toBe(true);
    await expectAbort(callPromise);
    expect(postgrest.requests).toHaveLength(1);
  });

  it("propagates cancellation during the second PostgREST selector lookup", async () => {
    const { postgrest, call } = setupHarness();
    const controller = new AbortController();
    const callPromise = call(WEB.entityId, controller.signal);

    const sel = await advanceToSelectorRead(postgrest, WEB);

    controller.abort();

    expect(sel.signal?.aborted).toBe(true);
    await expectAbort(callPromise);
    expect(postgrest.requests).toHaveLength(2);
  });

  it("cancels a superseded request via LatestRequest while the replacement completes with real data", async () => {
    const { postgrest, call } = setupHarness();
    const owner = new AbortController();
    const latestRequest = new LatestRequest(owner.signal);

    const supersededPromise = call(WEB.entityId, latestRequest.start());
    const supersededRead = await postgrest.nextRequest();
    expectRelationshipRead(supersededRead, WEB.entityId);

    const replacementPromise = call(PDF.entityId, latestRequest.start());
    expect(supersededRead.signal?.aborted).toBe(true);
    await expectAbort(supersededPromise);

    const sel = await advanceToSelectorRead(postgrest, PDF);
    sel.respondJson(PDF.selectorRows);

    await expect(replacementPromise).resolves.toEqual(PDF.expectedContext);
    expect(postgrest.requests).toHaveLength(3);
  });

  it("cancels in-flight reads on caller cleanup and background module cleanup", async () => {
    const { postgrest, pageInteractions, call } = setupHarness();

    const owner = new AbortController();
    const latestRequest = new LatestRequest(owner.signal);
    const callerCleanupPromise = call(WEB.entityId, latestRequest.start());

    const firstRead = await postgrest.nextRequest();
    expectRelationshipRead(firstRead, WEB.entityId);

    owner.abort();

    expect(firstRead.signal?.aborted).toBe(true);
    await expectAbort(callerCleanupPromise);
    expect(postgrest.requests).toHaveLength(1);

    const activeCaller = new AbortController();
    const bgCleanupPromise = call(WEB.entityId, activeCaller.signal);
    const sel = await advanceToSelectorRead(postgrest, WEB);

    await pageInteractions.cleanup();

    expect(sel.signal?.aborted).toBe(true);
    await expectAbort(bgCleanupPromise);
    expect(postgrest.requests).toHaveLength(3);
  });

  it("handles pre-abort and port cancellation over WebExtensionRpcTransport without serializing a signal", async () => {
    const { postgrest, call, chromePorts } = setupHarness("extension");
    if (!chromePorts) throw new Error("Expected paired Chrome runtime");

    const preAborted = new AbortController();
    preAborted.abort();

    await expectAbort(call(WEB.entityId, preAborted.signal));
    expect(chromePorts.connectCount).toBe(0);
    expect(chromePorts.postedRequests).toHaveLength(0);
    expect(postgrest.requests).toHaveLength(0);

    const inFlight = new AbortController();
    const cancelledPromise = call(WEB.entityId, inFlight.signal);

    const cancelledRead = await postgrest.nextRequest();
    expect(chromePorts.connectCount).toBe(1);
    expect(chromePorts.postedRequests).toHaveLength(1);
    expect(chromePorts.postedRequests[0]).toMatchObject({
      args: [{ contentEntityId: WEB.entityId }],
    });
    expect(chromePorts.postedRequests[0]).not.toHaveProperty("signal");
    expectRelationshipRead(cancelledRead, WEB.entityId);

    inFlight.abort();

    await expectAbort(cancelledPromise);
    expect(chromePorts.clientDisconnectCount).toBe(1);
    expect(cancelledRead.signal?.aborted).toBe(true);
    expect(postgrest.requests).toHaveLength(1);

    const followUpPromise = call(WEB.entityId);
    const sel = await advanceToSelectorRead(postgrest, WEB);
    sel.respondJson(WEB.selectorRows);

    await expect(followUpPromise).resolves.toEqual(WEB.expectedContext);
    expect(postgrest.requests).toHaveLength(3);
  });
});

function liveHistoryScope(req: CapturedRequest) {
  expect(req.table).toBe("list_chat_thread_history");
  expect(req.signal?.aborted).toBe(false);
  if (!req.body) throw new Error("Missing chat history request body");
  const body: { current_content_entity_id?: string } = JSON.parse(req.body);
  return body.current_content_entity_id;
}

describe("aiChat.getThreads cancellation", () => {
  it("cancels third-argument history reads directly and via ThreadHistoryPlugin", async () => {
    const { postgrest, rpcClient } = setupHarness();

    const ctrl = new AbortController();
    const directCall = rpcClient.aiChat.getThreads(
      "",
      { referenceContentEntityId: WEB.entityId },
      { signal: ctrl.signal },
    );
    const directRead = await postgrest.nextRequest();
    expect(liveHistoryScope(directRead)).toBe(WEB.entityId);

    ctrl.abort();
    expect(directRead.signal?.aborted).toBe(true);
    await expectAbort(directCall);

    const history = new ThreadHistoryPlugin({ bgModules: rpcClient });
    onTestFinished(() => history.cleanup());
    await history.initialize();

    history.reload({ currentPageContentId: WEB.entityId });
    const webRead = await postgrest.nextRequest();
    expect(liveHistoryScope(webRead)).toBe(WEB.entityId);

    history.toggleSection("allChats");
    const allRead = await postgrest.nextRequest();
    expect(liveHistoryScope(allRead)).toBeUndefined();

    history.reload({ currentPageContentId: PDF.entityId });
    expect(webRead.signal?.aborted).toBe(true);
    expect(allRead.signal?.aborted).toBe(true);

    const next = [await postgrest.nextRequest(), await postgrest.nextRequest()];
    expect(next.map(liveHistoryScope)).toEqual(
      expect.arrayContaining([PDF.entityId, undefined]),
    );

    await history.cleanup();
    expect(next.map((r) => r.signal?.aborted)).toEqual([true, true]);
    expect(history.state.loadError).toBeNull();
    expect(postgrest.requests).toHaveLength(5);
  });
});

describe("aiChat.getThread cancellation", () => {
  it("starts no citation lookup when the reader leaves during the thread query", async () => {
    const { auth, postgrest, rpcClient } = setupHarness();
    vi.spyOn(auth, "getCurrentUser").mockResolvedValue({
      uid: WEB.entityId,
      isAnonymous: false,
      email: null,
      displayName: null,
      photoURL: null,
      created_at: null,
    });
    const reader = new AbortController();
    const reading = rpcClient.aiChat.getThread(WEB.entityId, {
      signal: reader.signal,
    });
    const threadRead = await postgrest.nextRequest();
    expect(threadRead.table).toBe("get_accessible_chat_thread_with_references");

    reader.abort();
    await expectAbort(reading);
    expect(threadRead.signal?.aborted).toBe(true);
    const parts = [{ type: "text", text: `{{content:${PDF.entityId}}}` }];
    const messages = [{ role: "assistant", content: { parts } }];
    threadRead.respondJson([
      { payload: { id: WEB.entityId, type: "chatThread", messages } },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(postgrest.requests).toHaveLength(1);
  });
});
