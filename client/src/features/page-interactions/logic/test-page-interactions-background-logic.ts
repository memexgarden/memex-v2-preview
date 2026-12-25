import { Effect } from "effect";
import { vi } from "vitest";
import type { PageInteractionsEvent } from "./types";
import { PageInteractionsBackgroundLogic } from "./page-interactions-background-logic";

type Deps = ConstructorParameters<typeof PageInteractionsBackgroundLogic>[0];

export const USER_ID = "user-1";
export const TAG_ID = "7f0c3a64-5b5d-4a43-9d8a-7b5d4a1e0c01";
export const CONTENT_ID = "0708c211-06f0-5620-8f9a-7c816f94e620";

/** Hooks that the fake browser records, so that a test can fire them. */
interface BrowserHooks {
  historyUpdated?: (details: {
    frameId: number;
    tabId: number;
    url: string;
  }) => void;
  tabUpdated?: (details: {
    tabId: number;
    changedUrl: boolean;
    url?: string;
  }) => void;
  tabRemoved?: (tabId: number) => void;
  navigationCommitted?: (details: {
    frameId: number;
    tabId: number;
    url: string;
  }) => void;
  runtimeMessage?: (details: {
    message: { type: string };
    sender: Record<string, unknown>;
    sendResponse: (response: unknown) => void;
  }) => unknown;
}

function createFakeDeps({
  userId = USER_ID,
  outboxStorage,
}: {
  userId?: string | null;
  outboxStorage?: Deps["storage"]["saveOutbox"];
} = {}) {
  const hooks: BrowserHooks = {};
  const pageInteractionsStorage = {
    createTagEntity: vi.fn(async () => ({ id: TAG_ID })),
    getAllTagsSortedByLastUsed: vi.fn(async () => [
      { id: TAG_ID, name: "tag" },
    ]),
    getReferencedContentForUserLibraryEntry: vi.fn(),
    deleteTagEntity: vi.fn(async () => undefined),
    updateTagEntity: vi.fn(async () => undefined),
    getTagEntities: vi.fn(async () => [{ id: TAG_ID, name: "tag" }]),
    findContentEntityId: vi.fn(async (id: string) => id),
    addTagToContentEntity: vi.fn(async (id: string) => ({
      id,
      type: "web",
      tag_ids: [TAG_ID],
    })),
    getContentEntitiesByIds: vi.fn(async () => []),
    getCanonicalTagsForContentIds: vi.fn(
      async () => new Map([[CONTENT_ID, { tagIds: [TAG_ID], tagRatings: {} }]]),
    ),
    findPageEntityByExternalId: vi.fn(async () => null),
  };
  const saveOutbox = {
    enqueueSaveRequest: vi.fn(() => Effect.void),
    listDueSaveRequests: vi.fn(async () => [] as unknown[]),
    deleteSaveRequest: vi.fn(() => Effect.void),
    rewriteContentSaves: vi.fn(() => Effect.void),
    markSaveRequestFailed: vi.fn(() => Effect.void),
  };
  const contentChangesRealtime = { start: vi.fn(), stop: vi.fn() };
  const callFunction = vi.fn();
  const call = vi.fn();
  const handleUrlChanged = vi.fn(async () => undefined);
  const checkLoaded = vi.fn(async () => undefined);
  const setTagIds = vi.fn(async (_tagIds: string[]) => undefined);
  const captureError = vi.fn();
  const fetchPdfSource = vi.fn();
  const deps = {
    annotationLocks: navigator.locks,
    services: {
      auth: {
        getCurrentUser: vi.fn(async () => (userId ? { uid: userId } : null)),
        getCurrentSession: vi.fn(async () => ({ accessToken: "token" })),
        getCurrentUserWithAccessToken: vi.fn(),
      },
      cloudFunctions: { callFunction, call },
      errorHandling: { captureError },
      runtimeConfig: { publicOrigin: "http://localhost" },
      contentChangesRealtime,
      contentProcessingRealtime: { subscribe: vi.fn(), unsubscribe: vi.fn() },
      pageInteractions: {},
      logger: { error: vi.fn() },
    },
    storage: {
      pageInteractions: pageInteractionsStorage,
      saveOutbox: outboxStorage ?? saveOutbox,
    },
    contentScriptRpcClient: vi.fn(() => ({
      lifecycle: { checkLoaded },
      navigation: { handleUrlChanged },
    })),
    browser: {
      onHistoryStateUpdated: (cb: BrowserHooks["historyUpdated"]) => {
        hooks.historyUpdated = cb;
        return () => undefined;
      },
      onTabUpdated: (cb: BrowserHooks["tabUpdated"]) => {
        hooks.tabUpdated = cb;
        return () => undefined;
      },
      onTabRemoved: (cb: BrowserHooks["tabRemoved"]) => {
        hooks.tabRemoved = cb;
        return () => undefined;
      },
      onNavigationCommitted: (cb: BrowserHooks["navigationCommitted"]) => {
        hooks.navigationCommitted = cb;
        return () => undefined;
      },
      onRuntimeMessage: (cb: BrowserHooks["runtimeMessage"]) => {
        hooks.runtimeMessage = cb;
        return () => undefined;
      },
      getRuntimeId: () => "runtime-id",
      onRepeatingAlarm: () => undefined,
      createRepeatingAlarm: vi.fn(),
    },
    recentlyUsedTagsStorage: {
      getTagIds: vi.fn(async () => ["older-tag"]),
      setTagIds,
    },
    remoteMediaService: { fetchPdfSource },
    signedObjectUploadStorage: { upload: vi.fn() },
  } as unknown as Deps;
  return {
    deps,
    hooks,
    pageInteractionsStorage,
    saveOutbox,
    contentChangesRealtime,
    callFunction,
    call,
    handleUrlChanged,
    checkLoaded,
    setTagIds,
    captureError,
    fetchPdfSource,
  };
}

const logics: PageInteractionsBackgroundLogic[] = [];

export function createLogic(options?: Parameters<typeof createFakeDeps>[0]) {
  const fake = createFakeDeps(options);
  const logic = new PageInteractionsBackgroundLogic(fake.deps);
  logics.push(logic);
  const events: PageInteractionsEvent[] = [];
  logic.events.listen((event) => {
    events.push(event);
  });
  return { ...fake, logic, events };
}

/** Stops each Logic that `createLogic` made. Call it after each test. */
export async function cleanupLogics(): Promise<void> {
  while (logics.length > 0) {
    await logics.pop()?.cleanup();
  }
}
