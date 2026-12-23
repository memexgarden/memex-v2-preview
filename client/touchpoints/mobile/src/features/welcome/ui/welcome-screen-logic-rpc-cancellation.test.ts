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
import { buildDocumentGuardedScript } from "../utils/web-view-injected-scripts";
import { buildMobileNativeBridgeDispatchScript } from "../utils/native-dispatch-scripts";
import {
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

const latestDocumentKey = (t: Test): string => {
  const contexts = sidebarMessages(t).filter((m) => m.type === PAGE_CONTEXT);
  const last = contexts.at(-1)?.context as { documentKey: string } | undefined;
  if (!last?.documentKey) {
    throw new Error("Expected a sidebar page context with a documentKey");
  }
  return last.documentKey;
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

  it("lets submitted saves, downloads and shares continue after navigation or unmount (Rule W)", async () => {
    const t = await setupWelcomeScreenTest();
    await openChildAndReadySidebar(t);
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    t.app.globalLogic.plugins.auth.setNativeAuthSession({
      accessToken: `${encode({ alg: "none" })}.${encode({ iss: "http://127.0.0.1:54321", sub: "user-1" })}.signature`,
      refreshToken: "refresh-token",
      expiresAt: null,
      tokenType: "bearer",
      providerToken: null,
      providerRefreshToken: null,
    });
    await t.flush();

    let finishDownload!: (source: string) => void;
    const download = new Promise<string>((resolve) => {
      finishDownload = resolve;
    });
    const chunks = vi
      .spyOn(t.app.background.mobileContentScriptCache, "getDrawerChunksSource")
      .mockReturnValue(download);
    sendFromChild(t, {
      type: MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
      requestId: "chunk-request",
      runtimeVersion: "runtime-1",
      chunkIds: ["chunk-a"],
    });
    expect(chunks).toHaveBeenCalledOnce();
    const childScripts = t.scriptsFor("child").length;

    let resolveSave!: () => void;
    let saveFinished = false;
    vi.spyOn(t.app.background.welcome, "saveSidebarPage").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = () => {
            saveFinished = true;
            resolve();
          };
        }),
    );

    let resolveShare!: () => void;
    let shareFinished = false;
    vi.spyOn(t.app.services.nativeShare, "share").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveShare = () => {
            shareFinished = true;
            resolve({ status: "shared" });
          };
        }),
    );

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

    t.viewModel().handleChildWebViewLoadStart(navEvent(`${PAGE_URL}/next`));
    await t.flush();
    const sidebarScriptCountBeforeUnmount = t.scriptsFor("sidebar").length;
    await t.logic.cleanup();

    finishDownload("chunkA();");
    await expect(chunks.mock.results[0]?.value).resolves.toBe("chunkA();");
    expect(t.scriptsFor("child")).toHaveLength(childScripts);
    resolveSave();
    resolveShare();
    await t.flush();
    expect(saveFinished).toBe(true);
    expect(shareFinished).toBe(true);
    expect(t.scriptsFor("sidebar")).toHaveLength(
      sidebarScriptCountBeforeUnmount,
    );
  });
});
