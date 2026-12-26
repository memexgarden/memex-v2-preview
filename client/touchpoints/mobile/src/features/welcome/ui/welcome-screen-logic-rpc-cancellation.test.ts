import type {
  WebViewNavigationEvent,
  WebViewRenderProcessGoneEvent,
} from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
  MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
  MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/types";
import { MOBILE_SIDEBAR_READY_MESSAGE_TYPE } from "@app/common/features/mobile-browser/utils/page-bridge-protocol";
import { MOBILE_SHARE_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-share/types";
import {
  openCache,
  publishRuntime,
} from "~/features/mobile-content-script-cache/logic/test-fixtures/content-script-cache-harness";
import { buildDocumentGuardedScript } from "../utils/web-view-injected-scripts";
import { buildMobileNativeBridgeDispatchScript } from "../utils/native-dispatch-scripts";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

type Test = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;
type Dispatched = Record<string, unknown>;

const DASHBOARD = "http://127.0.0.1:3000";
const SIDEBAR_PAGE = `${DASHBOARD}/mobile-sidebar/`;
const PAGE_URL = "https://example.com/article";
const PAGE_CONTEXT = "MEMEX_MOBILE_SIDEBAR_PAGE_CONTEXT";

const navEvent = (url: string) =>
  ({ nativeEvent: { url } }) as WebViewNavigationEvent;

const sidebarMessages = (t: Test): Dispatched[] =>
  t.scriptsFor("sidebar").map((script) => {
    const detail = script.split("detail: ")[1]?.split(" }));")[0] ?? "null";
    return JSON.parse(detail) as Dispatched;
  });

const sendFromSidebar = (t: Test, data: unknown, url = SIDEBAR_PAGE) =>
  t.viewModel().handleSidebarWebViewMessage(webViewMessage(url, data));

const sendFromChild = (t: Test, data: unknown, url = PAGE_URL) =>
  t.viewModel().handleChildWebViewMessage(webViewMessage(url, data));

const openChildAndReadySidebar = async (t: Test, url = PAGE_URL) => {
  t.openPage(url);
  t.viewModel().handleChildWebViewLoadStart(navEvent(url));
  await t.flush();
  t.viewModel().handleSidebarWebViewLoadStart(navEvent(SIDEBAR_PAGE));
  sendFromSidebar(t, { type: MOBILE_SIDEBAR_READY_MESSAGE_TYPE });
  await t.flush();
};

const openChildWithRuntime = async (t: Test) => {
  const { cache, server } = openCache();
  const runtime = publishRuntime(server, "v1");
  await cache.refreshIfStale("manual");
  t.logic.receiveInputs(
    t.nextInputs({
      background: { ...t.app.background, mobileContentScriptCache: cache },
    }),
  );
  await openChildAndReadySidebar(t);
  return { cache, server, runtime };
};

const latestDocumentKey = (t: Test): string => {
  const contexts = sidebarMessages(t).filter((m) => m.type === PAGE_CONTEXT);
  const last = contexts.at(-1)?.context as { documentKey: string } | undefined;
  if (!last?.documentKey) {
    throw new Error("Expected a sidebar page context with a documentKey");
  }
  return last.documentKey;
};

const signIn = (t: Test) => {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  t.app.globalLogic.plugins.auth.setNativeAuthSession({
    accessToken: `${encode({ alg: "none" })}.${encode({ iss: "http://127.0.0.1:54321/api/v1/auth", sub: "user-1" })}.signature`,
    refreshToken: "refresh-token",
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    tokenType: "bearer",
    providerToken: null,
    providerRefreshToken: null,
  });
};

const holdCloudSave = (t: Test) => {
  const receipt = Promise.withResolvers<{
    ok: true;
    processingRequestId: string;
  }>();
  const save = vi
    .spyOn(t.app.services.welcomeCloud, "saveContentEntity")
    .mockReturnValue(receipt.promise);
  return {
    save,
    finish: () =>
      receipt.resolve({ ok: true, processingRequestId: crypto.randomUUID() }),
  };
};

vi.setConfig({ testTimeout: 30_000 });

describe("WelcomeScreenLogic mobile native RPC cancellation and isolation", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("relays RPC cancel messages in both directions only for the active documentKey", async () => {
    const t = await setupWelcomeScreenTest();
    await openChildAndReadySidebar(t);
    const key = latestDocumentKey(t);

    sendFromChild(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
      id: "read-1",
      documentKey: "forged-key",
    });
    expect(sidebarMessages(t).at(-1)).toEqual({
      type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
      id: "read-1",
      documentKey: key,
    });

    const cancelToChild = {
      type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
      id: "read-2",
      documentKey: key,
    } as const;
    sendFromSidebar(t, cancelToChild);
    expect(t.scriptsFor("child")).toEqual([
      buildDocumentGuardedScript(
        PAGE_URL,
        buildMobileNativeBridgeDispatchScript(cancelToChild),
      ),
    ]);

    sendFromSidebar(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
      id: "read-no-key",
    });
    sendFromSidebar(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_CANCEL_MESSAGE_TYPE,
      id: "read-stale",
      documentKey: "obsolete-doc",
    });
    expect(t.scriptsFor("child")).toHaveLength(1);
    await t.logic.cleanup();
  });

  it("blocks late responses after navigation, reload, render-process-gone, and reopen", async () => {
    const t = await setupWelcomeScreenTest();
    await openChildAndReadySidebar(t);
    const firstKey = latestDocumentKey(t);

    t.viewModel().handleChildWebViewLoadStart(navEvent(PAGE_URL));
    await t.flush();
    const reloadKey = latestDocumentKey(t);
    expect(reloadKey).not.toBe(firstKey);
    sendFromSidebar(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: "before-reload", result: "stale" },
      documentKey: firstKey,
    });
    expect(t.scriptsFor("child")).toEqual([]);

    t.viewModel().handleChildWebViewRenderProcessGone({
      nativeEvent: { didCrash: true },
    } as WebViewRenderProcessGoneEvent);
    sendFromSidebar(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: "late-1", result: "stale" },
      documentKey: reloadKey,
    });
    expect(t.scriptsFor("child")).toEqual([]);

    t.openPage(`${PAGE_URL}/replacement`);
    await t.flush();
    sendFromSidebar(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: "late-2", result: "stale" },
      documentKey: firstKey,
    });
    expect(t.scriptsFor("child")).toEqual([]);

    const initialReloadKey = t.logic.state.sidebarViewReloadKey;
    t.viewModel().handleSidebarWebViewRenderProcessGone({
      nativeEvent: { didCrash: false },
    } as WebViewRenderProcessGoneEvent);
    expect(t.logic.state.sidebarViewReloadKey).toBe(initialReloadKey + 1);
    await t.logic.cleanup();
  });

  it("removes a submitted share from storage when its receipt arrives after teardown", async () => {
    const t = await setupWelcomeScreenTest({
      inputs: {
        hasShareIntent: true,
        shareIntent: { ...emptyShareIntent, webUrl: PAGE_URL },
      },
    });
    const readQueue = () =>
      t.app.storage.asyncStorage.getItem("memex:mobile-link-save-queue:v2");
    const { save, finish } = holdCloudSave(t);
    signIn(t);
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    const requestId = t.logic.state.sharedSavePage?.requestId;
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ url: PAGE_URL }),
    );
    const pending = await readQueue();
    if (pending === null) throw new Error("Missing submitted link in storage");
    expect(JSON.parse(pending)).toEqual([
      {
        id: requestId,
        url: PAGE_URL,
        userId: "user-1",
        apiUrl: t.app.services.nativeRuntime.getNativeMobileApiUrl(),
        createdAt: expect.any(Number),
        status: "sending",
      },
    ]);

    await t.logic.cleanup();
    const calls = t.webViewCalls.length;
    expect(await readQueue()).toBe(pending);
    finish();
    await vi.waitFor(async () => expect(await readQueue()).toBe("[]"));
    expect(t.webViewCalls).toHaveLength(calls);
  });

  it("drops a failed chunk request when the same URL reloads", async () => {
    const t = await setupWelcomeScreenTest();
    const { cache, server, runtime } = await openChildWithRuntime(t);
    const chunk = "assets/notes.js";
    const url = runtime.urls.chunk(chunk);
    const release = server.hold(url);
    sendFromChild(t, {
      type: MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
      requestId: "before-reload",
      runtimeVersion: runtime.version,
      chunkIds: [chunk],
    });
    await vi.waitFor(() => expect(server.requestsFor(url)).toBe(1));
    const pending = cache.getDrawerChunksSource([chunk], runtime.version);
    t.viewModel().handleChildWebViewLoadStart(navEvent(PAGE_URL));
    await t.flush();
    server.remove(url);
    release();
    await expect(pending).rejects.toThrow("404");
    await t.flush();
    expect(server.requestsFor(url)).toBe(1);
    expect(t.scriptsFor("child").join("")).not.toContain("before-reload");
    expect(t.capturedErrors()).toEqual([]);
    await t.logic.cleanup();
  });

  it("keeps submitted sidebar saves, downloads and shares separate from the replacement page", async () => {
    const t = await setupWelcomeScreenTest();
    const { cache, server, runtime } = await openChildWithRuntime(t);
    signIn(t);
    await t.flush();

    const chunk = "assets/notes.js";
    const url = runtime.urls.chunk(chunk);
    const finishDownload = server.hold(url);
    sendFromChild(t, {
      type: MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
      requestId: "chunk-request",
      runtimeVersion: runtime.version,
      chunkIds: [chunk],
    });
    await vi.waitFor(() => expect(server.requestsFor(url)).toBe(1));
    const childScripts = t.scriptsFor("child").length;

    const { save, finish } = holdCloudSave(t);
    const share = Promise.withResolvers<{ status: "shared" }>();
    const nativeShare = vi
      .spyOn(t.app.services.nativeShare, "share")
      .mockReturnValue(share.promise);

    sendFromSidebar(t, {
      type: MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
      requestId: "save-rule-w",
      url: PAGE_URL,
    });
    sendFromSidebar(t, {
      type: MOBILE_SHARE_REQUEST_MESSAGE_TYPE,
      requestId: "share-rule-w",
      source: "sidebar",
      url: PAGE_URL,
    });
    await t.flush();

    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ url: PAGE_URL }),
    );
    expect(nativeShare).toHaveBeenCalledWith(
      expect.objectContaining({ url: PAGE_URL }),
    );
    expect(t.scriptsFor("sidebar").join("")).not.toContain("save-rule-w");
    t.viewModel().handleChildWebViewLoadStart(navEvent(`${PAGE_URL}/next`));
    await t.flush();
    const sidebarScriptCountBeforeUnmount = t.scriptsFor("sidebar").length;
    await t.logic.cleanup();

    finishDownload();
    finish();
    share.resolve({ status: "shared" });
    await expect(
      cache.getDrawerChunksSource([chunk], runtime.version),
    ).resolves.toBe(runtime.chunks[chunk]);
    expect(server.requestsFor(url)).toBe(1);
    await t.flush();
    expect(t.scriptsFor("child")).toHaveLength(childScripts);
    expect(t.scriptsFor("sidebar")).toHaveLength(
      sidebarScriptCountBeforeUnmount,
    );
  });
});
