import { describe, expect, it, vi } from "vitest";
import { PageInteractionsBackgroundLogic } from "./page-interactions-background-logic";
import { createRpcServer } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createWebExtensionRpcServerListener } from "@/features/web-extension-rpc/utils/transports/web-extension-server";
import { lazyBackgroundModule } from "@/features/core/live/background-worker/lazy-module";

const CONTENT_ID = "0708c211-06f0-5620-8f9a-7c816f94e620";
function make() {
  const getTab = vi.fn(async (id: number) => ({
    id,
    url: "https://x.com/a/status/12345",
  }));
  const preview = vi.fn(async (_tab?: number) => ({
    supportedTabs: [],
    unsupportedTabs: [],
  }));
  const callFunction = vi.fn(async (..._a: any[]) => {
    throw new Error("offline");
  });
  const getCurrentUser = vi.fn(async () => ({ uid: "u" }));
  const listDueSaveRequests = vi.fn(async () => []);
  const enqueueSaveRequest = vi.fn(async () => undefined);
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
  const deps: any = {
    services: {
      auth: {
        getCurrentUser,
        getCurrentSession: async () => ({ accessToken: "t" }),
        getCurrentUserWithAccessToken: async () => ({
          user: { uid: "u" },
          accessToken: "t",
        }),
      },
      cloudFunctions: { callFunction, call: callFunction },
      errorHandling: { captureError: vi.fn() },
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
      saveOutbox: {
        listDueSaveRequests,
        enqueueSaveRequest,
      },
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
    callFunction,
    getCurrentUser,
    listDueSaveRequests,
    enqueueSaveRequest,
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
describe("PageInteractionsBackgroundLogic over RPC with a calling tab", () => {
  it("releases a pending account lookup before a new run claims work", async () => {
    const { logic, getCurrentUser, listDueSaveRequests } = make();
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
      await vi.waitFor(() =>
        expect(listDueSaveRequests).toHaveBeenCalledOnce(),
      );
    } finally {
      release();
      await pending;
      await logic.cleanup();
    }
    expect(listDueSaveRequests).toHaveBeenCalledOnce();
  });

  it("refuses to retry an account-scoped save after the account changes", async () => {
    const { logic, callFunction, getCurrentUser, enqueueSaveRequest } = make();
    const { uid } = await getCurrentUser();
    callFunction.mockImplementationOnce(async () => {
      getCurrentUser.mockResolvedValue({ uid: "another-account" });
      throw new Error("offline");
    });
    const reply = await viaPort(logic)(
      "saveContentEntity",
      [
        {
          data: { url: "https://example.com/a" },
          expectedUserId: uid,
        },
      ],
      42,
    );
    expect(reply.error.errorCode).toBe("ACCOUNT_CHANGED");
    expect(enqueueSaveRequest).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("transfers a submitted receipt save to the outbox after disconnect", async () => {
    const { logic, callFunction, enqueueSaveRequest } = make();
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

    expect(callFunction).toHaveBeenCalledOnce();
    expect(enqueueSaveRequest).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ payload, source: "direct-save" }),
    );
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
