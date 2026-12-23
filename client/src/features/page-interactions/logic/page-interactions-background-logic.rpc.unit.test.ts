import { describe, expect, it, vi } from "vitest";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import {
  json,
  setUpCloudFunctionsService,
} from "@/features/cloud-functions/services/test-fixtures/cloud-functions-service-setup";
import type { CommonClientServices } from "@/features/core/live/services/types";
import { createOutbox } from "./test-save-outbox";
import type { PageInteractionsEvent } from "./types";
import { PageInteractionsBackgroundLogic } from "./page-interactions-background-logic";
import { createRpcServer } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createWebExtensionRpcServerListener } from "@/features/web-extension-rpc/utils/transports/web-extension-server";
import { lazyBackgroundModule } from "@/features/core/live/background-worker/lazy-module";

const CONTENT_ID = "0708c211-06f0-5620-8f9a-7c816f94e620";

function make(cloudFunctions?: CommonClientServices["cloudFunctions"]) {
  const getTab = vi.fn(async (id: number) => ({
    id,
    url: "https://x.com/a/status/12345",
  }));
  const preview = vi.fn(async (_tab?: number) => ({
    supportedTabs: [],
    unsupportedTabs: [],
  }));
  const callFunction = vi.fn<(...args: unknown[]) => Promise<unknown>>(
    async () => {
      throw new Error("offline");
    },
  );
  const user = { uid: "u" };
  const getCurrentUser = vi.fn(async (): Promise<typeof user | null> => user);
  const session = { accessToken: "t" };
  const getCurrentSession = vi.fn(
    async (): Promise<typeof session | null> => session,
  );
  const captureError = vi.fn();
  const outbox = createOutbox();
  const upsert = vi.fn(async (..._a: any[]) => undefined);
  const stop = vi.fn();
  const start = vi.fn();
  let tabRemoved: any;
  const on = () => () => () => undefined;
  let found = 0;
  const existing = {
    id: CONTENT_ID,
    type: "twitter",
    tag_ids: [],
    external_id: "12345",
  };
  const annotationBackups = { removeDraft: vi.fn(async () => undefined) };
  const deps: any = {
    annotationLocks: navigator.locks,
    annotationBackups,
    services: {
      auth: {
        getCurrentUser,
        getCurrentSession,
        getCurrentUserWithAccessToken: async () => ({
          user: { uid: "u" },
          accessToken: "t",
        }),
      },
      cloudFunctions: cloudFunctions ?? { callFunction, call: callFunction },
      errorHandling: { captureError },
      runtimeConfig: { publicOrigin: "o" },
      contentChangesRealtime: { start, stop },
      contentProcessingRealtime: {},
      pageInteractions: { getCurrentWindowTabImportPreview: preview },
      logger: { error: vi.fn() },
    },
    storage: {
      pageInteractions: {
        findContentEntityId: async () => null,
        findPageEntityByExternalId: async (_id: string, o: any) =>
          "includeFullText" in o ? existing : (found++, null),
        findContentInUserLibraryByExternalId: async () => existing,
        upsertFailedUrlInboxEntry: upsert,
      },
      failedUrlInbox: new Proxy({}, { get: () => upsert }),
      saveOutbox: outbox.storage,
    },
    contentScriptRpcClient: () => ({
      lifecycle: {
        checkLoaded: async () => {
          throw new Error("closed");
        },
      },
    }),
    browser: {
      getTab,
      onHistoryStateUpdated: on(),
      onTabUpdated: on(),
      onNavigationCommitted: on(),
      onRuntimeMessage: on(),
      onTabRemoved: (cb: any) => {
        tabRemoved = cb;
        return () => undefined;
      },
      onRepeatingAlarm: () => () => undefined,
      createRepeatingAlarm: vi.fn(),
      getRuntimeId: () => "r",
    },
    recentlyUsedTagsStorage: {
      getTagIds: async () => [],
      setTagIds: async () => undefined,
    },
  };
  return {
    logic: new PageInteractionsBackgroundLogic(deps),
    annotationBackups,
    callFunction,
    getCurrentUser,
    user,
    getCurrentSession,
    session,
    captureError,
    outbox,
    getTab,
    preview,
    upsert,
    start,
    stop,
    closeTab: (id: number) => tabRemoved(id),
  };
}
function viaPort(module: any, disconnect?: AbortSignal) {
  const t = new DirectRpcTransport();
  createRpcServer(t, { pageInteractions: module } as any);
  const listener = createWebExtensionRpcServerListener({
    portNamePrefix: "rpc",
    registry: t.registry,
    trace: () => undefined,
  });
  return (methodName: string, args: unknown[], tabId: number) =>
    new Promise<any>((resolve) => {
      let onMsg: any;
      listener({
        name: "rpc1",
        sender: { tab: { id: tabId } },
        onMessage: {
          addListener: (f: any) => {
            onMsg = f;
          },
        },
        onDisconnect: {
          addListener(listener: () => void) {
            disconnect?.addEventListener("abort", listener);
          },
          removeListener(listener: () => void) {
            disconnect?.removeEventListener("abort", listener);
            if (disconnect?.aborted) resolve(undefined);
          },
        },
        postMessage: resolve,
      } as any);
      onMsg({
        type: "RPC_REQUEST",
        id: "1",
        moduleName: "pageInteractions",
        methodName,
        args,
      });
    });
}
describe("PageInteractionsBackgroundLogic save outbox", () => {
  it("uses the owner session and keeps a failed receipt after sign-out", async () => {
    const transport = new TestCloudFunctionsService();
    const submit = vi.spyOn(transport, "callFunction");
    const { logic, getCurrentUser, getCurrentSession, session, user, outbox } =
      make(transport);
    const payload = {
      data: { url: "https://example.com/a" },
      responseMode: "receipt" as const,
    };
    const failure = new Error("offline");
    transport.setMockResponse("save-content-entity", async () => {
      getCurrentUser.mockResolvedValue(null);
      throw failure;
    });

    await expect(logic.saveContentEntity(payload)).rejects.toBe(failure);

    expect(getCurrentSession).toHaveBeenCalledExactlyOnceWith({
      userId: user.uid,
    });
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      "save-content-entity",
      payload,
      { accessToken: session.accessToken },
    );
    expect(await outbox.rows()).toMatchObject([
      { userId: user.uid, payload, attemptCount: 0 },
    ]);
    await logic.cleanup();
  });

  it("rejects a stale account before submitting a save", async () => {
    const transport = new TestCloudFunctionsService();
    const { logic, getCurrentUser, getCurrentSession, user, outbox } =
      make(transport);
    const submit = vi.fn();
    transport.setMockResponse("save-content-entity", submit);
    getCurrentUser.mockResolvedValue(null);
    getCurrentSession.mockResolvedValueOnce(null);

    await expect(
      logic.saveContentEntity({
        data: { url: "https://example.com/a" },
        expectedUserId: user.uid,
      }),
    ).rejects.toMatchObject({ errorCode: "ACCOUNT_CHANGED" });

    expect(submit).not.toHaveBeenCalled();
    expect(await outbox.rows()).toEqual([]);
    await logic.cleanup();
  });

  it("propagates a session lookup failure before sending or queuing a save", async () => {
    const { logic, getCurrentSession, callFunction, outbox } = make();
    const failure = new Error("session unavailable");
    getCurrentSession.mockRejectedValueOnce(failure);

    await expect(
      logic.saveContentEntity({
        data: { url: "https://example.com/a" },
        responseMode: "receipt",
      }),
    ).rejects.toBe(failure);

    expect(callFunction).not.toHaveBeenCalled();
    expect(await outbox.rows()).toEqual([]);
    await logic.cleanup();
  });

  it("keeps a rejected live receipt pinned to its original session", async () => {
    const { service, authorizations, requests } = setUpCloudFunctionsService({
      signedIn: true,
      replies: [() => json({ message: "Invalid JWT" }, 401)],
    });
    const { logic, getCurrentSession, user, outbox } = make(service);
    const session = { accessToken: "owner-token" };
    getCurrentSession.mockResolvedValueOnce(session);
    const payload = {
      data: { url: "https://example.com/a" },
      responseMode: "receipt" as const,
    };

    await expect(logic.saveContentEntity(payload)).rejects.toThrow(
      "Invalid JWT",
    );

    expect(getCurrentSession).toHaveBeenCalledExactlyOnceWith({
      userId: user.uid,
    });
    expect(authorizations()).toEqual([`Bearer ${session.accessToken}`]);
    expect(await requests[0].json()).toEqual(payload);
    expect(await outbox.rows()).toMatchObject([
      { userId: user.uid, payload, attemptCount: 0 },
    ]);
    await logic.cleanup();
  });

  it("keeps a failed save with its owner while another save finishes", async () => {
    const { logic, callFunction, getCurrentUser, user, outbox } = make();
    const failure = new Error("offline");
    let reject!: (error: Error) => void;
    callFunction.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    const input = { data: { url: "https://example.com/a" } };
    const first = logic.saveContentEntity(input);
    await vi.waitFor(() => expect(callFunction).toHaveBeenCalledOnce());
    callFunction.mockResolvedValueOnce({ results: [] });
    await logic.saveContentEntityBatch({ items: [] });
    expect(await outbox.rows()).toEqual([]);
    await logic.cleanup();
    getCurrentUser.mockResolvedValue(null);
    reject(failure);

    await expect(first).rejects.toBe(failure);
    expect(await outbox.rows()).toMatchObject([
      {
        userId: user.uid,
        payload: input,
        source: "direct-save",
        attemptCount: 0,
      },
    ]);
  });

  it("settles a claimed batch once without publishing into a restarted run", async () => {
    const { logic, callFunction, outbox, user, captureError } = make();
    const item = { data: { url: "https://example.com/a" } };
    const payload = {
      items: [
        { data: { url: "https://example.com/b" } },
        item,
        { data: { url: "https://example.com/c" } },
      ],
    };
    await expect(logic.saveContentEntityBatch(payload)).rejects.toThrow(
      "offline",
    );
    const [initial] = await outbox.rows();
    expect(initial).toMatchObject({
      userId: user.uid,
      payload,
      attemptCount: 0,
    });
    await logic.replayQueuedSaveRequests();
    expect(await outbox.rows()).toMatchObject([
      { id: initial.id, payload, attemptCount: 1, lastErrorMessage: "offline" },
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
    await vi.waitFor(() => expect(callFunction).toHaveBeenCalledTimes(3));
    const [leased] = await outbox.rows();
    expect(leased).toMatchObject({ id: initial.id, payload, attemptCount: 1 });
    expect(leased.nextRetryAt).toBeGreaterThan(Date.now());
    await logic.cleanup();
    await logic.initialize();
    const events: PageInteractionsEvent[] = [];
    logic.events.listen((event) => {
      events.push(event);
    });
    expect(await outbox.rows()).toEqual([leased]);
    finish();
    await logic.replayQueuedSaveRequests();

    expect(await outbox.rows()).toMatchObject([
      {
        id: initial.id,
        payload: { items: [item] },
        attemptCount: 2,
        nextRetryAt: Number.MAX_SAFE_INTEGER,
        lastErrorMessage: "offline",
      },
    ]);
    expect(outbox.reads).toEqual([user.uid, user.uid]);
    expect(callFunction).toHaveBeenCalledTimes(3);
    expect(captureError).toHaveBeenCalledTimes(2);
    expect(events).toEqual([]);
    await logic.cleanup();
  });

  it("reports a session failure after cleanup while the claim stays leased", async () => {
    const { logic, outbox, getCurrentSession, captureError, callFunction } =
      make();
    const input = { data: { url: "https://example.com/a" } };
    await expect(logic.saveContentEntity(input)).rejects.toThrow("offline");
    let reject!: (error: Error) => void;
    getCurrentSession.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    const replay = logic.replayQueuedSaveRequests();
    await vi.waitFor(() => expect(getCurrentSession).toHaveBeenCalledTimes(2));
    const [leased] = await outbox.rows();
    expect(leased.nextRetryAt).toBeGreaterThan(Date.now());
    await logic.cleanup();
    const failure = new Error("session unavailable");
    reject(failure);
    await replay;
    expect(await outbox.rows()).toEqual([leased]);
    expect(callFunction).toHaveBeenCalledOnce();
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      failure,
      expect.objectContaining({
        context: "page-interactions:save-outbox-replay",
      }),
    );
  });

  it("releases a pending account lookup before a new run claims work", async () => {
    const { logic, getCurrentUser, outbox, user, captureError, callFunction } =
      make();
    const payload = {
      data: { url: "https://example.com/a" },
      responseMode: "receipt" as const,
    };
    await expect(logic.saveContentEntity(payload)).rejects.toThrow("offline");
    const [queued] = await outbox.rows();
    expect(queued).toMatchObject({ userId: user.uid, payload });
    callFunction.mockResolvedValueOnce({
      ok: true,
      processingRequestId: queued.id,
    });
    let release!: () => void;
    getCurrentUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ uid: "old-account" });
        }),
    );
    await logic.initialize();
    const pending = logic.replayQueuedSaveRequests();
    await logic.cleanup();
    await logic.initialize();
    try {
      await vi.waitFor(async () => expect(await outbox.rows()).toEqual([]));
      expect(outbox.reads).toEqual([user.uid]);
    } finally {
      release();
      await pending;
      await logic.cleanup();
    }
    expect(outbox.reads).toEqual([user.uid]);
    expect(callFunction).toHaveBeenCalledTimes(2);
    expect(await outbox.rows()).toEqual([]);
    expect(captureError).not.toHaveBeenCalled();
  });
});

describe("PageInteractionsBackgroundLogic over RPC with a calling tab", () => {
  it("refuses to retry an account-scoped save after the account changes", async () => {
    const { logic, callFunction, getCurrentUser, user, outbox } = make();
    callFunction.mockImplementationOnce(async () => {
      getCurrentUser.mockResolvedValue({ uid: "another-account" });
      throw new Error("offline");
    });
    const reply = await viaPort(logic)(
      "saveContentEntity",
      [
        {
          data: { url: "https://example.com/a" },
          expectedUserId: user.uid,
        },
      ],
      42,
    );
    expect(reply.error.errorCode).toBe("ACCOUNT_CHANGED");
    expect(await outbox.rows()).toEqual([]);
    await logic.cleanup();
  });

  it("transfers a submitted receipt save to the outbox after disconnect", async () => {
    const { logic, callFunction, user, outbox } = make();
    const port = new AbortController();
    const payload = {
      data: { url: "https://example.com/a" },
      responseMode: "receipt",
    };
    const request = viaPort(logic, port.signal)(
      "saveContentEntity",
      [payload],
      42,
    );
    port.abort();
    await logic.cleanup();
    await expect(request).resolves.toBeUndefined();

    // Disconnect ends the RPC wait before the background write commits.
    await vi.waitFor(async () => {
      expect(await outbox.rows()).toMatchObject([
        { userId: user.uid, payload, source: "direct-save", attemptCount: 0 },
      ]);
    });
    expect(callFunction).toHaveBeenCalledOnce();
  });

  it.each(["eager", "lazy"])(
    "saveCurrentPage over the extension port (%s module)",
    async (mode) => {
      const f = make();
      const mod =
        mode === "eager"
          ? f.logic
          : lazyBackgroundModule(
              { captureError: vi.fn() } as any,
              async () => f.logic as any,
              { saveCurrentPage: "call" } as any,
            ).module;
      const res = await viaPort(mod)("saveCurrentPage", [], 42);
      expect(res.error ?? res.message ?? null, JSON.stringify(res)).toBeNull();
      expect(f.getTab).toHaveBeenCalledWith(42);
    },
  );
  it("import preview receives the calling tab", async () => {
    const f = make();
    await viaPort(f.logic)("getCurrentWindowTabImportPreview", [], 42);
    expect(f.preview).toHaveBeenCalledWith(42);
  });
  it("saveCurrentWindowTabs uses the window of the calling tab", async () => {
    const f = make();
    await viaPort(f.logic)("saveCurrentWindowTabs", [{ tabIds: [] }], 42);
    expect(f.preview).toHaveBeenCalledWith(42);
  });
  it("closing the calling tab drops its content subscription", async () => {
    const f = make();
    await f.logic.initialize();
    await viaPort(f.logic)(
      "subscribeToContentChanges",
      [{ subscriptionId: "a" }],
      42,
    );
    expect(f.start).toHaveBeenCalledTimes(1);
    f.closeTab(42);
    expect(f.stop).toHaveBeenCalledTimes(1);
  });
  it("tagging an unsaved page starts the page save for the calling tab", async () => {
    const f = make();
    void viaPort(f.logic)(
      "addTagRelationship",
      [
        {
          contentEntityId: "https://x.com/a/status/12345",
          tagId: "t",
          startSaveIfMissing: true,
        },
      ],
      42,
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(f.getTab).toHaveBeenCalledWith(42);
  });
});

function note() {
  const f = make();
  const save = (text: string) =>
    f.logic.saveAnnotationWithRelationships({
      annotationId: CONTENT_ID,
      expectedUserId: "u",
      annotationMetadata: { text },
      tag_ids: [],
      isUpdate: true,
    });
  return { ...f, save };
}

it("keeps a successful edit when outbox deletion fails", async () => {
  const { logic, save, outbox, callFunction, captureError } = note();
  await expect(save("old")).rejects.toThrow("offline");
  const error = new Error("delete failed");
  vi.spyOn(outbox.storage, "deleteSaveRequest").mockRejectedValueOnce(error);
  callFunction.mockResolvedValue({});
  await save("new");
  expect(captureError).toHaveBeenCalledWith(error, expect.anything());
  await logic.replayQueuedSaveRequests();
  expect(callFunction).toHaveBeenCalledTimes(2);
  await logic.cleanup();
});

it("orders a live edit behind replay and keeps only the latest failed revision", async () => {
  const { logic, outbox, callFunction, annotationBackups, save } = note();
  await expect(save("old")).rejects.toThrow("offline");
  await expect(save("latest")).rejects.toThrow("offline");
  expect(await outbox.rows()).toMatchObject([
    { payload: { data: { text: "latest" } } },
  ]);
  const gate = Promise.withResolvers<void>();
  callFunction.mockImplementationOnce(() => gate.promise.then(() => ({})));
  const replay = logic.replayQueuedSaveRequests();
  await vi.waitFor(() => expect(callFunction).toHaveBeenCalledTimes(3));
  const edit = save("new");
  callFunction.mockResolvedValueOnce({});
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(callFunction).toHaveBeenCalledTimes(3);
  gate.resolve();
  await Promise.all([replay, edit]);
  expect(annotationBackups.removeDraft).toHaveBeenCalledWith(
    expect.objectContaining({ userId: "u", annotationId: CONTENT_ID }),
  );
  expect(callFunction.mock.calls[3]?.[1]).toMatchObject({
    data: { text: "new" },
  });
  expect(await outbox.rows()).toEqual([]);
  await logic.cleanup();
});
