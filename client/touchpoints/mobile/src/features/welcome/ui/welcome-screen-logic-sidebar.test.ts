import type { WebViewNavigationEvent } from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
  MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT,
  MOBILE_SHELL_RPC_MODULE_NAME,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
  MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
  MOBILE_SIDEBAR_READY_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/page-bridge-protocol";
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
const PAGE_HELPER_READY = "MEMEX_MOBILE_SIDEBAR_PAGE_HELPER_READY";
const SIDEBAR_COMMAND = "MEMEX_MOBILE_SIDEBAR_COMMAND";
// The limits of the queue for page helper messages: count and total length.
const QUEUE_MAX_MESSAGES = 200;
const QUEUE_MAX_LENGTH = 16 * 1024 * 1024;

const navEvent = (url: string) =>
  ({ nativeEvent: { url } }) as unknown as WebViewNavigationEvent;

/** The messages that the Logic dispatched into the sidebar view, in order. */
const sidebarMessages = (t: Test): Dispatched[] =>
  t.scriptsFor("sidebar").map((script) => {
    const detail = script.split("detail: ")[1]?.split(" }));")[0] ?? "null";
    return JSON.parse(detail) as Dispatched;
  });

const sendFromSidebar = (t: Test, data: unknown, url = SIDEBAR_PAGE) =>
  t.viewModel().handleSidebarWebViewMessage(webViewMessage(url, data));

const sendFromChild = (t: Test, data: unknown, url = PAGE_URL) =>
  t.viewModel().handleChildWebViewMessage(webViewMessage(url, data));

const rpcRequest = (id: string, documentKey?: string) => ({
  type: MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
  request: {
    type: "RPC_REQUEST",
    id,
    moduleName: "settings",
    methodName: "getLocalSetting",
    args: [],
  },
  documentKey,
});

/** Opens the website view on a new document. Its page helper is not ready. */
const openChild = async (t: Test) => {
  t.logic.operations.openUrlInChildWebView(PAGE_URL);
  t.viewModel().handleChildWebViewLoadStart(navEvent(PAGE_URL));
  await t.flush();
};

const loadSidebar = (t: Test, url = SIDEBAR_PAGE) =>
  t.viewModel().handleSidebarWebViewLoadStart(navEvent(url));

/** Gets the sidebar view ready; `load: false` keeps the held messages. */
const readySidebar = async (t: Test, { load = true } = {}) => {
  if (load) {
    loadSidebar(t);
  }
  sendFromSidebar(t, { type: MOBILE_SIDEBAR_READY_MESSAGE_TYPE });
  await t.flush();
};

const currentDocumentKey = (t: Test) => {
  const context = sidebarMessages(t).find(
    (message) => message.type === PAGE_CONTEXT,
  );
  const pageContext = context?.context as { documentKey: string } | undefined;
  return pageContext?.documentKey;
};

// The real test services start slowly when the machine is busy.
vi.setConfig({ testTimeout: 30_000 });

describe("WelcomeScreenLogic sidebar view", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("offers the sidebar page of the instance origin to the view", async () => {
    const t = await setupWelcomeScreenTest();
    expect(t.viewModel().sidebarViewUrl).toBe(
      `${SIDEBAR_PAGE}?mobileApp=1&mobilePlatform=ios`,
    );
    await t.logic.cleanup();
  });

  it("takes messages only from the sidebar page of the instance origin", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    const initialState = { ...t.logic.state };
    const open = {
      type: MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
      request: "open",
      layout: "overlay",
    };
    const panelOpen = {
      ...initialState,
      sidebarPanel: { isOpen: true, layout: "overlay", sideWidthPx: null },
    };
    // The sidebar page was never reported by a native event.
    sendFromSidebar(t, open);
    expect(t.logic.state).toEqual(initialState);
    loadSidebar(t, `${DASHBOARD}/dashboard`);
    sendFromSidebar(t, open);
    expect(t.logic.state).toEqual(initialState);
    // Another origin as sender.
    loadSidebar(t);
    sendFromSidebar(t, open, "https://example.com/mobile-sidebar/");
    expect(t.logic.state).toEqual(initialState);
    // Data that is too long, or not a message.
    sendFromSidebar(t, `${"x".repeat(8 * 1024 * 1024)}1`);
    sendFromSidebar(t, "not json");
    expect(t.logic.state).toEqual(initialState);
    sendFromSidebar(t, open);
    expect(t.logic.state).toEqual(panelOpen);
    // A navigation state change away from the sidebar page ends the trust,
    // and one back to it gives the trust again.
    t.viewModel().handleSidebarNavigationStateChange({
      url: `${DASHBOARD}/dashboard`,
    } as never);
    sendFromSidebar(t, { ...open, request: "close" });
    expect(t.logic.state).toEqual(panelOpen);
    t.viewModel().handleSidebarNavigationStateChange({
      url: SIDEBAR_PAGE,
    } as never);
    sendFromSidebar(t, { ...open, request: "close" });
    expect(t.logic.state).toEqual({
      ...initialState,
      sidebarPanel: { isOpen: false, layout: "overlay", sideWidthPx: null },
    });
    await t.logic.cleanup();
  });

  it("takes no sidebar message while no website view is open", async () => {
    const t = await setupWelcomeScreenTest();
    const initialState = { ...t.logic.state };
    loadSidebar(t);
    sendFromSidebar(t, { type: MOBILE_SIDEBAR_READY_MESSAGE_TYPE });
    sendFromSidebar(t, {
      type: MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
      request: "open",
      layout: "overlay",
    });
    await t.flush();
    expect(t.logic.state).toEqual(initialState);
    expect(sidebarMessages(t)).toEqual([]);
    await t.logic.cleanup();
  });

  it("tells a sidebar view that gets ready the page, the page helper and the held messages", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    loadSidebar(t);
    sendFromChild(t, { type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE });
    sendFromChild(t, rpcRequest("held-1", "page-chosen-key"));
    sendFromChild(t, {
      type: MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
      action: "savePage",
      selectorId: "selector-1",
      triggerViewportY: 0.5,
    });
    await t.flush();
    // Held while the sidebar view is not ready: no dispatch, panel stays shut.
    expect(sidebarMessages(t)).toEqual([]);
    expect(t.logic.state.sidebarPanel).toEqual({
      isOpen: false,
      layout: null,
      sideWidthPx: null,
    });

    await readySidebar(t, { load: false });
    const messages = sidebarMessages(t);
    const documentKey = currentDocumentKey(t);
    expect(messages).toEqual([
      {
        type: PAGE_CONTEXT,
        context: {
          url: PAGE_URL,
          title: null,
          documentKey,
          canGoBack: true,
          canGoForward: false,
          isLoading: true,
          savedUrl: null,
        },
      },
      { type: PAGE_HELPER_READY, documentKey },
      // The key of the page is replaced with the key of the document.
      { ...rpcRequest("held-1", documentKey) },
      {
        type: SIDEBAR_COMMAND,
        action: "savePage",
        selectorId: "selector-1",
        triggerViewportY: 0.5,
      },
    ]);
    // The queue is empty after the flush: a second ready sends no old message.
    sendFromSidebar(t, { type: MOBILE_SIDEBAR_READY_MESSAGE_TYPE });
    expect(sidebarMessages(t).slice(4)).toEqual([messages[0], messages[1]]);
    await t.logic.cleanup();
  });

  it("sends the page helper ready message only for the current document", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    await readySidebar(t);
    expect(sidebarMessages(t).map((m) => m.type)).toEqual([PAGE_CONTEXT]);
    sendFromChild(t, { type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE });
    expect(sidebarMessages(t).map((m) => m.type)).toEqual([
      PAGE_CONTEXT,
      PAGE_HELPER_READY,
    ]);
    // A new document is not ready until its page helper says so.
    t.viewModel().handleChildWebViewLoadStart(navEvent(`${PAGE_URL}/2`));
    await t.flush();
    const key = currentDocumentKey(t);
    expect(
      sidebarMessages(t).filter(
        (message) => message.type === PAGE_HELPER_READY,
      ),
    ).toEqual([{ type: PAGE_HELPER_READY, documentKey: key }]);
    sendFromChild(t, { type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE });
    const ready = sidebarMessages(t).filter(
      (m) => m.type === PAGE_HELPER_READY,
    );
    expect(ready).toHaveLength(2);
    expect(ready[1]?.documentKey).not.toBe(key);
    await t.logic.cleanup();
  });

  it("sends the page context only when it changed", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    await readySidebar(t);
    await t.flush();
    expect(sidebarMessages(t)).toHaveLength(1);
    // A state change that leaves the context as it is sends nothing.
    t.viewModel().handleChildNavigationStateChange({
      url: PAGE_URL,
      title: "",
      canGoBack: true,
      canGoForward: false,
      loading: false,
    } as never);
    await t.flush();
    expect(sidebarMessages(t)).toHaveLength(1);
    t.viewModel().handleChildNavigationStateChange({
      url: `${PAGE_URL}#part`,
      title: "Article",
      canGoBack: false,
      canGoForward: true,
      loading: false,
    } as never);
    await t.flush();
    const messages = sidebarMessages(t);
    expect(messages).toHaveLength(2);
    expect(messages[1]).toEqual({
      type: PAGE_CONTEXT,
      context: {
        url: `${PAGE_URL}#part`,
        title: "Article",
        documentKey: currentDocumentKey(t),
        canGoBack: true,
        canGoForward: true,
        isLoading: true,
        savedUrl: null,
      },
    });
    await t.logic.cleanup();
  });

  it("holds messages of the page helper until the sidebar view is ready and sends later ones at once", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    await readySidebar(t);
    sendFromChild(t, rpcRequest("live-1"));
    sendFromChild(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: "live-2" },
    });
    sendFromChild(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
      event: { type: "RPC_EVENT", moduleName: "m", event: "e", args: [1] },
    });
    const key = currentDocumentKey(t);
    expect(sidebarMessages(t).slice(1)).toEqual([
      rpcRequest("live-1", key),
      {
        type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
        response: { type: "RPC_RESPONSE", id: "live-2" },
        documentKey: key,
      },
      {
        type: MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
        event: { type: "RPC_EVENT", moduleName: "m", event: "e", args: [1] },
        documentKey: key,
      },
    ]);
    await t.logic.cleanup();
  });

  it("drops the held messages of a document that a new document replaces", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    loadSidebar(t);
    sendFromChild(t, rpcRequest("old-document"));
    t.viewModel().handleChildWebViewLoadStart(navEvent(`${PAGE_URL}/next`));
    sendFromChild(t, rpcRequest("new-document"));
    await readySidebar(t, { load: false });
    const requests = sidebarMessages(t).filter(
      (message) =>
        message.type === MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    );
    expect(requests).toEqual([
      rpcRequest("new-document", currentDocumentKey(t)),
    ]);
    await t.logic.cleanup();
  });

  it("drops the held messages when the sidebar view loads again", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    sendFromChild(t, rpcRequest("held"));
    loadSidebar(t);
    await readySidebar(t);
    expect(
      sidebarMessages(t).filter(
        (m) => m.type === MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
      ),
    ).toEqual([]);
    await t.logic.cleanup();
  });

  it("holds at most 200 messages for a sidebar view that is not ready", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    loadSidebar(t);
    for (let index = 0; index < QUEUE_MAX_MESSAGES + 5; index++) {
      sendFromChild(t, rpcRequest(`message-${index}`));
    }
    await readySidebar(t, { load: false });
    const requests = sidebarMessages(t).filter(
      (message) =>
        message.type === MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    ) as ReturnType<typeof rpcRequest>[];
    expect(requests).toHaveLength(QUEUE_MAX_MESSAGES);
    expect(requests[0]?.request.id).toBe("message-0");
    expect(requests.at(-1)?.request.id).toBe(
      `message-${QUEUE_MAX_MESSAGES - 1}`,
    );
    await t.logic.cleanup();
  }, 60_000);

  it("holds messages for a sidebar view that is not ready only up to the total length", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    loadSidebar(t);
    const big = (id: string) => ({
      ...rpcRequest(id),
      request: { ...rpcRequest(id).request, args: ["x".repeat(6_000_000)] },
    });
    sendFromChild(t, big("big-1"));
    sendFromChild(t, big("big-2"));
    // Together with the first two it passes the limit.
    sendFromChild(t, big("big-3"));
    sendFromChild(t, rpcRequest("small"));
    expect(QUEUE_MAX_LENGTH).toBeLessThan(18_000_000);
    await readySidebar(t, { load: false });
    const ids = sidebarMessages(t)
      .filter((m) => m.type === MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE)
      .map((m) => (m.request as { id: string }).id);
    expect(ids).toEqual(["big-1", "big-2", "small"]);
    await t.logic.cleanup();
  }, 60_000);

  it("opens the panel at once when the page helper asks for it of a ready sidebar view", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    await readySidebar(t);
    const open = {
      type: MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
      action: "menu",
    };
    // No panel layout is known yet: the sidebar view opens its panel itself.
    sendFromChild(t, open);
    expect(t.logic.state.sidebarPanel).toEqual({
      isOpen: false,
      layout: null,
      sideWidthPx: null,
    });
    sendFromSidebar(t, {
      type: MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
      request: "close",
      layout: "side",
      sideWidthPx: 320,
    });
    expect(t.logic.state.sidebarPanel).toEqual({
      isOpen: false,
      layout: "side",
      sideWidthPx: 320,
    });
    sendFromChild(t, open);
    expect(t.logic.state.sidebarPanel).toEqual({
      isOpen: true,
      layout: "side",
      sideWidthPx: 320,
    });
    expect(sidebarMessages(t).slice(1)).toEqual([
      { type: SIDEBAR_COMMAND, action: "menu" },
      { type: SIDEBAR_COMMAND, action: "menu" },
    ]);
    await t.logic.cleanup();
  });

  it("relays sidebar view calls only to the document that they name", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    await readySidebar(t);
    const key = currentDocumentKey(t);
    const request = rpcRequest("to-page", key);
    sendFromSidebar(t, request);
    expect(t.scriptsFor("child")).toEqual([
      buildDocumentGuardedScript(
        PAGE_URL,
        buildMobileNativeBridgeDispatchScript(request as never),
      ),
    ]);
    // No key, a key of an old document, or an event for the theme: no relay.
    sendFromSidebar(t, rpcRequest("no-key"));
    sendFromSidebar(t, rpcRequest("old", "old-document-key"));
    sendFromSidebar(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: "r" },
      documentKey: "old-document-key",
    });
    expect(t.scriptsFor("child")).toHaveLength(1);
    const response = {
      type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
      response: { type: "RPC_RESPONSE", id: "r" },
      documentKey: key,
    };
    sendFromSidebar(t, response);
    sendFromSidebar(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
      event: { type: "RPC_EVENT", moduleName: "m", event: "e", args: [] },
      documentKey: key,
    });
    expect(t.scriptsFor("child")).toHaveLength(3);
    // The page URL comes from native events: a new document moves the guard.
    t.viewModel().handleChildWebViewLoadStart(navEvent(`${PAGE_URL}/next`));
    sendFromSidebar(t, response);
    expect(t.scriptsFor("child")).toHaveLength(3);
    await t.logic.cleanup();
  });

  it("applies the color theme of the sidebar view and does not relay it", async () => {
    const t = await setupWelcomeScreenTest();
    await openChild(t);
    await readySidebar(t);
    const setTheme = vi.spyOn(t.app.globalLogic, "setColorThemeFromWebRuntime");
    sendFromSidebar(t, {
      type: MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
      event: {
        type: "RPC_EVENT",
        moduleName: MOBILE_SHELL_RPC_MODULE_NAME,
        event: MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT,
        args: [{ colorTheme: "dark", colorThemePreference: "dark" }],
      },
      documentKey: currentDocumentKey(t),
    });
    expect(setTheme).toHaveBeenCalledExactlyOnceWith("dark", "dark");
    expect(t.scriptsFor("child")).toEqual([]);
    await t.logic.cleanup();
  });
});
