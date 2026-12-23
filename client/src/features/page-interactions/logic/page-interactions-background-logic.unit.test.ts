import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageInteractionsEvent } from "./types";
import { PageInteractionsBackgroundLogic } from "./page-interactions-background-logic";

type Deps = ConstructorParameters<typeof PageInteractionsBackgroundLogic>[0];

const USER_ID = "user-1";
const TAG_ID = "7f0c3a64-5b5d-4a43-9d8a-7b5d4a1e0c01";
const CONTENT_ID = "0708c211-06f0-5620-8f9a-7c816f94e620";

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

function createFakeDeps({ userId = USER_ID as string | null } = {}) {
  const hooks: BrowserHooks = {};
  const pageInteractionsStorage = {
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
    enqueueSaveRequest: vi.fn(async () => undefined),
    listDueSaveRequests: vi.fn(async () => [] as unknown[]),
    deleteSaveRequest: vi.fn(async () => undefined),
    markSaveRequestFailed: vi.fn(async () => undefined),
  };
  const contentChangesRealtime = { start: vi.fn(), stop: vi.fn() };
  const callFunction = vi.fn();
  const call = vi.fn();
  const handleUrlChanged = vi.fn(async () => undefined);
  const checkLoaded = vi.fn(async () => undefined);
  const setTagIds = vi.fn(async () => undefined);
  const captureError = vi.fn();
  const fetchPdfSource = vi.fn();
  const deps = {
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
    storage: { pageInteractions: pageInteractionsStorage, saveOutbox },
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

function createLogic(options?: Parameters<typeof createFakeDeps>[0]) {
  const fake = createFakeDeps(options);
  const logic = new PageInteractionsBackgroundLogic(fake.deps);
  logics.push(logic);
  const events: PageInteractionsEvent[] = [];
  logic.events.listen((event) => {
    events.push(event);
  });
  return { ...fake, logic, events };
}

afterEach(async () => {
  while (logics.length > 0) {
    await logics.pop()?.cleanup();
  }
});

describe("PageInteractionsBackgroundLogic tags", () => {
  it("deletes a tag for the current user and reports the deletion", async () => {
    const { logic, pageInteractionsStorage, events } = createLogic();

    await logic.deleteTag({ tagId: TAG_ID });

    expect(pageInteractionsStorage.deleteTagEntity).toHaveBeenCalledWith(
      TAG_ID,
      USER_ID,
    );
    expect(events).toEqual([
      {
        type: "tagsStorageChanges",
        changes: {
          created: [],
          updated: [],
          deleted: [{ id: TAG_ID, data: undefined, writePending: false }],
        },
      },
    ]);
  });

  it("refuses to rename a tag without a signed-in user", async () => {
    const { logic, pageInteractionsStorage } = createLogic({ userId: null });

    await expect(
      logic.renameTag({ tagId: TAG_ID, name: "new" }),
    ).rejects.toThrow("User ID is required");
    expect(pageInteractionsStorage.updateTagEntity).not.toHaveBeenCalled();
  });

  it("attaches an existing tag to saved content and records its use", async () => {
    const { logic, pageInteractionsStorage, setTagIds, events } = createLogic();

    await logic.addTagRelationship({
      contentEntityId: CONTENT_ID,
      tagId: TAG_ID,
      startSaveIfMissing: false,
    });

    expect(pageInteractionsStorage.addTagToContentEntity).toHaveBeenCalledWith(
      CONTENT_ID,
      TAG_ID,
      { user_id: USER_ID },
    );
    expect(setTagIds).toHaveBeenCalledWith([TAG_ID, "older-tag"]);
    expect(events.map((event) => event.type)).toEqual(["entityUpdated"]);
  });

  it("reads the tags of the content with a valid ID only", async () => {
    const { logic, pageInteractionsStorage } = createLogic();

    const result = await logic.getTagsForContentIds({
      contentIds: [CONTENT_ID, "not-a-uuid", CONTENT_ID],
    });

    expect(
      pageInteractionsStorage.getCanonicalTagsForContentIds,
    ).toHaveBeenCalledWith(USER_ID, [CONTENT_ID]);
    expect(result).toEqual({
      [CONTENT_ID]: { tagIds: [TAG_ID], tagRatings: {} },
    });
  });
});

describe("PageInteractionsBackgroundLogic saves", () => {
  it("keeps a failed save with its owner while another save finishes", async () => {
    const { logic, deps, callFunction, saveOutbox } = createLogic();
    const failure = new Error("offline");
    let reject!: (error: Error) => void;
    callFunction.mockReturnValueOnce(new Promise((_, fail) => (reject = fail)));
    const input = { data: { url: "https://example.com/a" } };
    const first = logic.saveContentEntity(input);
    await vi.waitFor(() => expect(callFunction).toHaveBeenCalledOnce());
    callFunction.mockResolvedValueOnce({ results: [] });
    await logic.saveContentEntityBatch({ items: [] });
    await logic.cleanup();
    vi.mocked(deps.services.auth.getCurrentUser).mockResolvedValue(null);
    reject(failure);

    await expect(first).rejects.toBe(failure);
    expect(saveOutbox.enqueueSaveRequest).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: USER_ID, payload: input }),
    );
  });

  it("settles a claimed batch once without publishing into a restarted run", async () => {
    const { logic, callFunction, saveOutbox } = createLogic();
    const item = { data: { url: "https://example.com/a" } };
    saveOutbox.listDueSaveRequests.mockResolvedValueOnce([
      {
        id: CONTENT_ID,
        userId: USER_ID,
        functionName: "save-content-entity",
        payload: {
          items: [
            { data: { url: "https://example.com/b" } },
            item,
            { data: { url: "https://example.com/c" } },
          ],
        },
        attemptCount: 1,
      },
    ]);
    let finish!: () => void;
    callFunction.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () =>
          resolve({
            results: [
              { ok: true, queued: true },
              { ok: false, error: "offline" },
              { ok: false, errorCode: "SAVE_CONTENT_INSUFFICIENT_CREDITS" },
            ],
          });
      }),
    );
    await logic.initialize();
    await vi.waitFor(() => expect(callFunction).toHaveBeenCalledOnce());
    await logic.cleanup();
    await logic.initialize();
    const events: PageInteractionsEvent[] = [];
    logic.events.listen((event) => {
      events.push(event);
    });
    finish();
    await logic.replayQueuedSaveRequests();

    expect(saveOutbox.markSaveRequestFailed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        id: CONTENT_ID,
        payload: { items: [item] },
        nextRetryAt: Number.MAX_SAFE_INTEGER,
      }),
    );
    expect(saveOutbox.listDueSaveRequests).toHaveBeenCalledOnce();
    expect(events).toEqual([]);
  });

  it("queues a failed direct save for a later retry and rethrows", async () => {
    const { logic, callFunction, saveOutbox } = createLogic();
    const failure = Object.assign(new Error("offline"), {
      errorCode: "network",
    });
    callFunction.mockRejectedValueOnce(failure);
    const input = { data: { url: "https://example.com/a" } };

    await expect(logic.saveContentEntity(input)).rejects.toBe(failure);

    expect(saveOutbox.enqueueSaveRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        functionName: "save-content-entity",
        payload: input,
        userId: USER_ID,
        source: "direct-save",
      }),
    );
  });

  it("does not queue a save that failed for missing credits", async () => {
    const { logic, callFunction, saveOutbox } = createLogic();
    callFunction.mockRejectedValueOnce(
      Object.assign(new Error("credits"), {
        errorCode: "SAVE_CONTENT_INSUFFICIENT_CREDITS",
      }),
    );

    await expect(
      logic.saveContentEntity({ data: { url: "https://example.com/a" } }),
    ).rejects.toThrow("credits");
    expect(saveOutbox.enqueueSaveRequest).not.toHaveBeenCalled();
  });

  it("reports a created entity after a saved page", async () => {
    const { logic, callFunction, events } = createLogic();
    const entity = { id: CONTENT_ID, type: "web", url: "https://example.com" };
    callFunction.mockResolvedValueOnce({
      entity,
      entities: [entity],
      isNew: true,
    });

    const saved = await logic.saveContentEntity({
      data: { url: "https://example.com" },
    });

    expect(saved.id).toBe(CONTENT_ID);
    expect(events).toEqual([
      {
        type: "entityCreated",
        entity: expect.objectContaining({ id: CONTENT_ID }),
      },
    ]);
  });

  it("replays a queued save and deletes it from the outbox", async () => {
    const { logic, callFunction, saveOutbox, events } = createLogic();
    const entity = { id: CONTENT_ID, type: "web", url: "https://example.com" };
    saveOutbox.listDueSaveRequests.mockResolvedValueOnce([
      {
        id: "queued-1",
        userId: USER_ID,
        functionName: "save-content-entity",
        payload: { data: { url: "https://example.com" } },
        attemptCount: 0,
      },
    ]);
    callFunction.mockResolvedValueOnce({
      entity,
      entities: [entity],
      isNew: false,
    });

    await logic.replayQueuedSaveRequests();

    expect(saveOutbox.deleteSaveRequest).toHaveBeenCalledWith("queued-1");
    expect(events.map((event) => event.type)).toEqual([
      "entityUpdated",
      "queuedSavesReplayed",
    ]);
  });

  it("marks a queued save as failed and reports the error when it fails again", async () => {
    const { logic, callFunction, saveOutbox, captureError } = createLogic();
    saveOutbox.listDueSaveRequests.mockResolvedValueOnce([
      {
        id: "queued-1",
        userId: USER_ID,
        functionName: "save-content-entity",
        payload: { data: { url: "https://example.com" } },
        attemptCount: 0,
      },
    ]);
    callFunction.mockRejectedValueOnce(new Error("still offline"));

    await logic.replayQueuedSaveRequests();

    expect(saveOutbox.markSaveRequestFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "queued-1",
        errorMessage: "still offline",
      }),
    );
    expect(captureError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "still offline" }),
      expect.objectContaining({
        context: "page-interactions:save-outbox-replay",
      }),
    );
  });
});

describe("PageInteractionsBackgroundLogic reads", () => {
  it("reads a shared entity without a session when a public token exists", async () => {
    const { logic, callFunction } = createLogic({ userId: null });
    callFunction.mockResolvedValueOnce([]);

    await logic.getContentEntities({
      contentIds: [CONTENT_ID],
      publicToken: "token",
    });

    expect(callFunction).toHaveBeenCalledWith(
      "get-content-entities",
      expect.objectContaining({
        contentIds: [CONTENT_ID],
        publicToken: "token",
      }),
      { skipJwtCheck: true },
    );
  });

  it("returns no entities for a signed-out reader", async () => {
    const { logic, callFunction } = createLogic({ userId: null });

    await expect(
      logic.getContentEntities({ contentIds: [CONTENT_ID] }),
    ).resolves.toEqual([]);
    expect(callFunction).not.toHaveBeenCalled();
  });

  it("fetches a PDF and names it from the response header", async () => {
    const { logic, fetchPdfSource } = createLogic();
    fetchPdfSource.mockResolvedValueOnce({
      bytes: new Uint8Array([72, 105]),
      resolvedSourceUrl: "https://example.com/files/raw",
      contentDisposition: "attachment; filename*=UTF-8''Report%20One.pdf",
    });

    const result = await logic.fetchPdfBytesByUrl({
      url: " https://example.com/files/raw ",
    });

    expect(fetchPdfSource).toHaveBeenCalledWith(
      "https://example.com/files/raw",
    );
    expect(result).toEqual({
      pdfBase64: btoa("Hi"),
      sourceUrl: "https://example.com/files/raw",
      sourceFileName: "Report One.pdf",
    });
  });

  it("names a fetched PDF from the last URL segment without a header", async () => {
    const { logic, fetchPdfSource } = createLogic();
    fetchPdfSource.mockResolvedValueOnce({
      bytes: new Uint8Array([1]),
      resolvedSourceUrl: "https://example.com/files/My%20Paper.pdf",
      contentDisposition: null,
    });

    const result = await logic.fetchPdfBytesByUrl({
      url: "https://example.com/x",
    });

    expect(result.sourceFileName).toBe("My Paper.pdf");
  });

  it("rejects an empty PDF URL", async () => {
    const { logic } = createLogic();

    await expect(logic.fetchPdfBytesByUrl({ url: "  " })).rejects.toThrow(
      "PDF URL is required",
    );
  });
});

describe("PageInteractionsBackgroundLogic content change subscriptions", () => {
  it("starts the realtime service once and stops it with the last subscription", async () => {
    const { logic, contentChangesRealtime } = createLogic();

    await logic.subscribeToContentChanges({ subscriptionId: "a" });
    await logic.subscribeToContentChanges({ subscriptionId: "b" });
    expect(contentChangesRealtime.start).toHaveBeenCalledTimes(2);
    expect(contentChangesRealtime.start).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_ID }),
    );

    await logic.unsubscribeFromContentChanges({ subscriptionId: "a" });
    expect(contentChangesRealtime.stop).not.toHaveBeenCalled();
    await logic.unsubscribeFromContentChanges({ subscriptionId: "b" });
    expect(contentChangesRealtime.stop).toHaveBeenCalledTimes(1);
  });

  it("forwards realtime updates as events", async () => {
    const { logic, contentChangesRealtime, events } = createLogic();

    await logic.subscribeToContentChanges({ subscriptionId: "a" });
    const { onUpdate } = contentChangesRealtime.start.mock.calls[0][0];
    onUpdate({ type: "changed", entityIds: ["x"] });
    onUpdate({ type: "resync" });

    expect(events).toEqual([
      { type: "contentEntitiesChanged", entityIds: ["x"] },
      { type: "contentEntitiesResyncRequired" },
    ]);
  });

  it("stops the realtime service when the Logic is cleaned up", async () => {
    const { logic, contentChangesRealtime } = createLogic();
    await logic.initialize();
    await logic.subscribeToContentChanges({ subscriptionId: "a" });

    await logic.cleanup();

    expect(contentChangesRealtime.stop).toHaveBeenCalled();
  });

  it("keeps a subscription without a tab when another tab closes", async () => {
    const { logic, hooks, contentChangesRealtime } = createLogic();
    await logic.initialize();
    await logic.subscribeToContentChanges({ subscriptionId: "a" });

    // No RPC context, so the subscription has no tab: closing a tab keeps it.
    hooks.tabRemoved?.(5);
    expect(contentChangesRealtime.stop).not.toHaveBeenCalled();
  });
});

describe("PageInteractionsBackgroundLogic tab URL tracking", () => {
  it("tells a live content script about a history change", async () => {
    const { logic, hooks, handleUrlChanged } = createLogic();
    await logic.initialize();

    hooks.navigationCommitted?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/a",
    });
    hooks.historyUpdated?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/b",
    });
    await vi.waitFor(() => expect(handleUrlChanged).toHaveBeenCalledTimes(1));

    expect(handleUrlChanged).toHaveBeenCalledWith({
      url: "https://example.com/b",
      wasSPAUpdate: true,
    });
    expect(logic.state.lastNotifiedUrls.get(3)).toBe("example.com/b");
  });

  it("ignores a repeated URL and a sub-frame", async () => {
    const { logic, hooks, handleUrlChanged } = createLogic();
    await logic.initialize();

    hooks.navigationCommitted?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/a",
    });
    hooks.historyUpdated?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/a",
    });
    hooks.historyUpdated?.({
      frameId: 1,
      tabId: 3,
      url: "https://example.com/other",
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(handleUrlChanged).not.toHaveBeenCalled();
  });

  it("forgets the URL of a closed tab", async () => {
    const { logic, hooks } = createLogic();
    await logic.initialize();
    hooks.navigationCommitted?.({
      frameId: 0,
      tabId: 3,
      url: "https://example.com/a",
    });

    hooks.tabRemoved?.(3);

    expect(logic.state.lastNotifiedUrls.has(3)).toBe(false);
  });

  it("refuses a command from a sender that is not a Memex page", async () => {
    const { logic, hooks } = createLogic();
    await logic.initialize();
    const sendResponse = vi.fn();

    const handled = hooks.runtimeMessage?.({
      message: { type: "OPEN_PAGE_WITH_SIDEBAR" },
      sender: { id: "other-extension", frameId: 0 },
      sendResponse,
    });

    expect(handled).toBe(false);
    expect(sendResponse).toHaveBeenCalledWith({
      status: "error",
      message: "Sender is not a configured Memex instance",
    });
  });
});
