// @vitest-environment happy-dom
import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import type {
  CommonDatabase,
  CommonDatabaseClient,
} from "@app/common/features/core/database/database-client-types";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import {
  LANDING_DEMO_ACCOUNT_EMAIL,
  LOCAL_LANDING_DEMO_OWNER_USER_ID,
} from "@app/common/features/demo-mode/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import { createPageInteractionsBackground } from "@/features/core/live/create-page-interactions-background";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import instagramTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/f7b5c5e9-9a24-576b-93b2-644bfb92af65/transcript/b28fd7bc460a05af2cb4aa7b4c4780dc0e04908e2336063439abb387c45d8bea.json";
import {
  showPostVideoTranscriptEffect,
  type PostVideoContentTranscriptDeps,
} from "./post-video-transcript";
import {
  TWEET_ENTITY_ID,
  TWEET_URL,
  tweetWithVideoTranscript,
} from "./test-reader-sidebar-fixtures";

const API_URL = "http://127.0.0.1:54321";
const REAL_TRANSCRIPT = instagramTranscriptJson.en;

let dbSeq = 0;

function assertInstance<T>(val: unknown, ctor: new (...args: never[]) => T): T {
  if (!(val instanceof ctor)) throw new Error(`Expected ${ctor.name}`);
  return val;
}

function createRealHarness(options: { signal: AbortSignal }) {
  const transport = new DirectRpcTransport();
  const jobLookups: URL[] = [];

  const postgrestFetch: typeof fetch = async (input) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
    );
    const table = url.pathname.split("/").pop();
    if (table !== "content_processing_requests") {
      throw new Error(`Unexpected PostgREST table: ${table}`);
    }
    jobLookups.push(url);
    return new Response(JSON.stringify(null), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const db: CommonDatabaseClient = createClient<CommonDatabase>(
    API_URL,
    "local-anon-key",
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: `post-video-transcript-${++dbSeq}`,
      },
      global: { fetch: postgrestFetch },
    },
  );
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: API_URL });
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
  };
  const bgServices = setupBackgroundTestServices({
    webExtAPIs,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => API_URL,
    getFunctionsUrl: () => API_URL,
    ...rpc,
  });
  vi.spyOn(bgServices.auth, "getCurrentUser").mockResolvedValue({
    uid: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    isAnonymous: false,
    email: LANDING_DEMO_ACCOUNT_EMAIL,
    displayName: null,
    photoURL: null,
    created_at: null,
  });

  vi.spyOn(bgServices.auth, "getCurrentSession").mockResolvedValue({
    accessToken: "test-access-token",
    refreshToken: "test-refresh-token",
    expiresAt: null,
    tokenType: "bearer",
    providerToken: null,
    providerRefreshToken: null,
  });

  const cloudFunctions = assertInstance(
    bgServices.cloudFunctions,
    TestCloudFunctionsService,
  );
  const saveDeferred = Promise.withResolvers<{
    entity: ContentEntity;
    entities: ContentEntity[];
    isNew: boolean;
  }>();
  const savePayloads: Array<Record<string, unknown> | undefined> = [];
  cloudFunctions.setMockResponse(
    "save-content-entity",
    async (payload?: Record<string, unknown>) => {
      savePayloads.push(payload);
      return saveDeferred.promise;
    },
  );

  const pageInteractionsBg = createPageInteractionsBackground({
    webExtAPIs,
    services: bgServices,
    storage: setupStorage({ database: createDatabaseService(db) }),
    annotationBackups: new GlobalUIStorage({
      storage: webExtAPIs.storage.local,
      locks: navigator.locks,
    }),
    ...rpc,
  });
  const createdEntities: ContentEntity[] = [];
  const savedEventReceived = Promise.withResolvers<ContentEntity>();
  pageInteractionsBg.events.listen((event) => {
    if (event.type === "entityCreated") {
      createdEntities.push(event.entity);
      savedEventReceived.resolve(event.entity);
    }
  });

  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const reports: ErrorHandlingBackgroundEvent[] = [];
  errorHandlingEvents.listen((event) => void reports.push(event));
  const unregisterServer = createRpcServer(transport, {
    pageInteractions: pageInteractionsBg,
    errorHandling: { events: errorHandlingEvents, remoteInterface: {} },
  });
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(transport);

  const uiServices = {
    ...setupContentScriptTestServices({
      webExtAPIs,
      window,
      document,
      runtimeConfig: createAppRuntimeConfig(),
      bgModules,
    }),
    logger: new MemoryLoggerService(),
  };
  const globalLogic = new ContentScriptGlobalUILogic({
    services: uiServices,
    bgModules,
    rpcTransport: transport,
    createPluginFactories: createGlobalUIPluginFactories,
    initialInputs: {
      unmountContentScript: () => {},
      disableSystemThemeDetection: true,
      skipStoredThemePreferenceRead: true,
    },
  });

  onTestFinished(async () => {
    globalLogic.cleanup();
    unregisterServer();
    transport.destroy();
    await pageInteractionsBg.cleanup();
  });

  const uiEvents = new EventEmitter<ExtUIEvent>();
  const state: Record<string, unknown> = {
    contentKey: `twitter-video-transcript:${TWEET_URL}`,
  };
  const setState = vi.fn((patch: Record<string, unknown>) => {
    Object.assign(state, patch);
  });

  const deps: PostVideoContentTranscriptDeps = {
    globalLogic,
    getEvents: () => uiEvents,
    setActivePageVideoElement: vi.fn(),
    getState: () => state as { contentKey: string | null },
    setState: setState as PostVideoContentTranscriptDeps["setState"],
    errorHandling: { events: errorHandlingEvents },
    signal: options.signal,
    pageInteractions: bgModules.pageInteractions,
  };

  return {
    deps,
    state,
    globalLogic,
    jobLookups,
    savePayloads,
    saveDeferred,
    createdEntities,
    savedEventReceived,
    reports,
  };
}

function trackAbortListeners(signal: AbortSignal) {
  const active = new Set<EventListenerOrEventListenerObject>();
  const originalAdd = signal.addEventListener.bind(signal);
  const originalRemove = signal.removeEventListener.bind(signal);
  vi.spyOn(signal, "addEventListener").mockImplementation(
    (type, listener, options) => {
      if (type === "abort" && listener) active.add(listener);
      return originalAdd(type, listener, options);
    },
  );
  vi.spyOn(signal, "removeEventListener").mockImplementation(
    (type, listener, options) => {
      if (type === "abort" && listener) active.delete(listener);
      return originalRemove(type, listener, options);
    },
  );
  return { count: () => active.size };
}

describe("showPostVideoTranscriptEffect", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("cancels the 1s poll timer immediately when the real background save wins", async () => {
    const viewer = new AbortController();
    const abortListeners = trackAbortListeners(viewer.signal);
    const harness = createRealHarness({ signal: viewer.signal });

    const showing = Effect.runPromiseExit(
      showPostVideoTranscriptEffect(
        harness.deps,
        { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
        `twitter-video-transcript:${TWEET_URL}`,
      ),
      { signal: viewer.signal },
    );

    await vi.advanceTimersByTimeAsync(100);
    expect(harness.jobLookups).toHaveLength(1);
    expect(harness.jobLookups[0]?.searchParams.get("content_entity_id")).toBe(
      `eq.${TWEET_ENTITY_ID}`,
    );
    expect(vi.getTimerCount()).toBe(1);

    const savedTweet = tweetWithVideoTranscript(REAL_TRANSCRIPT);
    harness.saveDeferred.resolve({
      entity: savedTweet,
      entities: [savedTweet],
      isNew: true,
    });
    await showing;

    expect(vi.getTimerCount()).toBe(0);
    expect(abortListeners.count()).toBe(0);
    expect(harness.state.showTranscript).toBe("success");
    expect(
      (harness.state.transcript as Array<{ text: string }>).map(
        (segment) => segment.text,
      ),
    ).toEqual(REAL_TRANSCRIPT.map((segment) => segment.text));
    expect(harness.globalLogic.state.contentEntities[TWEET_ENTITY_ID]?.id).toBe(
      TWEET_ENTITY_ID,
    );
    expect(harness.createdEntities.map((entity) => entity.id)).toEqual([
      TWEET_ENTITY_ID,
    ]);
  });

  it("cancels the 1s poll timer when the viewer closes while letting the real background save finish (Rule W)", async () => {
    const viewer = new AbortController();
    const abortListeners = trackAbortListeners(viewer.signal);
    const harness = createRealHarness({ signal: viewer.signal });

    const showing = Effect.runPromiseExit(
      showPostVideoTranscriptEffect(
        harness.deps,
        { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
        `twitter-video-transcript:${TWEET_URL}`,
      ),
      { signal: viewer.signal },
    );

    await vi.advanceTimersByTimeAsync(100);
    expect(harness.jobLookups).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(1);

    viewer.abort();
    await showing;

    expect(vi.getTimerCount()).toBe(0);
    expect(abortListeners.count()).toBe(0);
    expect(harness.savePayloads).toHaveLength(1);
    expect(harness.createdEntities).toHaveLength(0);

    // Rule W: the background save finishes and emits the saved entity after the viewer closes.
    const savedTweet = tweetWithVideoTranscript(REAL_TRANSCRIPT);
    harness.saveDeferred.resolve({
      entity: savedTweet,
      entities: [savedTweet],
      isNew: true,
    });
    const persisted = await harness.savedEventReceived.promise;

    expect(persisted.id).toBe(TWEET_ENTITY_ID);
    expect(harness.createdEntities).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(harness.jobLookups).toHaveLength(1);
  });

  it.each([
    { name: "while the reader is open", closes: false },
    { name: "after the reader closes", closes: true },
  ])("reports a failed save of the post once, $name", async ({ closes }) => {
    const viewer = new AbortController();
    const harness = createRealHarness({ signal: viewer.signal });
    const showing = Effect.runPromiseExit(
      showPostVideoTranscriptEffect(
        harness.deps,
        { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
        `twitter-video-transcript:${TWEET_URL}`,
      ),
      { signal: viewer.signal },
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(harness.savePayloads).toHaveLength(1);

    if (closes) viewer.abort();
    harness.saveDeferred.reject(new Error("post is private"));
    await showing;
    await vi.advanceTimersByTimeAsync(100);

    const saveReports = harness.reports.filter(
      (report) =>
        report.type === "captureError" &&
        report.options.context === "reader-sidebar:save-post-for-transcript",
    );
    expect(saveReports).toHaveLength(1);
  });
});
