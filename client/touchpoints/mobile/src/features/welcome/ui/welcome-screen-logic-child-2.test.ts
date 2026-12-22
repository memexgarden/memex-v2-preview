import type {
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewNavigation,
  WebViewNavigationEvent,
  WebViewRenderProcessGoneEvent,
} from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE } from "./mobile-webview-bridge";
import { MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE } from "./welcome-screen-helpers";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

const MEMEX = "http://127.0.0.1:3000";
const SITE = "https://example.com/article";
const SOURCE = "globalThis.__sidebarRuntime = 1;";
const URLS = ["core", "drawer", "chunk-a", "chunk-b"].map(
  (name) => `${MEMEX}/sidebar-runtime/${name}.js`,
);
const SOURCES = [SOURCE, "drawer();", "chunkA();", "chunkB();"];
const manifestFor = (version: string) => ({
  enabled: true,
  protocolVersion: 3,
  version,
  stages: {
    core: { scriptUrl: URLS[0] },
    drawer: {
      scriptUrl: URLS[1],
      entryDeps: [],
      chunks: {
        "chunk-a": { scriptUrl: URLS[2] },
        "chunk-b": { scriptUrl: URLS[3] },
      },
    },
  },
});
const response = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
  text: async () => String(body),
});

/** The real cache reads the runtime through the mobileContentScript service. */
async function setup(options: { serve?: boolean } = {}) {
  const t = await setupWelcomeScreenTest();
  const runtime = { version: "runtime-1" };
  const fetch = vi.spyOn(t.app.services.mobileContentScript, "fetch");
  if (options.serve !== false) {
    fetch.mockImplementation(async (url) => {
      if (url.endsWith("manifest.json")) {
        return response(manifestFor(runtime.version));
      }
      return response(SOURCES[URLS.indexOf(url)] ?? "");
    });
  }
  const openLink = vi
    .spyOn(t.app.services.nativeLinking, "openUrl")
    .mockResolvedValue(undefined);
  const captureError = vi.spyOn(t.app.services.errorHandling, "captureError");
  const manifestFetches = () =>
    fetch.mock.calls.filter(([url]) => url.endsWith("manifest.json")).length;
  return {
    ...t,
    runtime,
    fetch,
    openLink,
    captureError,
    manifestFetches,
    settle: () => vi.advanceTimersByTimeAsync(0),
    child: () => t.webViewCalls.filter((call) => call.surface === "child"),
    contexts: () => captureError.mock.calls.map(([, o]) => o?.context),
  };
}
type Test = Awaited<ReturnType<typeof setup>>;

const sendFrom = (t: Test, url: string, data: unknown) =>
  t.viewModel().handleChildWebViewMessage(webViewMessage(url, data));
const send = (t: Test, data: unknown) => sendFrom(t, SITE, data);
const documentStarted = (t: Test, documentId: string, url = SITE) =>
  send(t, {
    type: MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE,
    url,
    documentId,
  });
const nativeEvent = (nativeEvent: object) =>
  ({ nativeEvent }) as unknown as WebViewErrorEvent;
const runtimeScripts = (t: Test) =>
  t.scriptsFor("child").filter((script) => script.includes(SOURCE));

/** Opens the child, loads the runtime and starts its first document. */
async function openWithRuntime(t: Test) {
  t.logic.operations.openUrlInChildWebView(SITE);
  await vi.advanceTimersByTimeAsync(50);
  documentStarted(t, "doc-1");
  await t.flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("WelcomeScreenLogic child web view: errors", () => {
  it("records a load error, an HTTP error and a stopped process, and reports each", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    const handlers = t.viewModel();
    handlers.handleChildWebViewError(
      nativeEvent({
        code: -1009,
        url: "https://example.com/e",
        description: "Offline",
      }),
    );
    expect(t.logic.state.childWebViewState).toMatchObject({
      error: { url: "https://example.com/e", description: "Offline" },
      isLoading: false,
    });
    handlers.handleChildWebViewError(
      nativeEvent({ code: 5, url: "", description: "" }),
    );
    expect(t.logic.state.childWebViewState?.error).toEqual({
      url: SITE,
      description: "This site did not load.",
    });
    handlers.handleChildWebViewHttpError({
      nativeEvent: { statusCode: 503, url: "https://example.com/h" },
    } as unknown as WebViewHttpErrorEvent);
    expect(t.logic.state.childWebViewState?.error).toEqual({
      url: "https://example.com/h",
      description: "This site returned HTTP 503.",
    });
    handlers.handleChildWebViewRenderProcessGone({
      nativeEvent: { didCrash: true },
    } as unknown as WebViewRenderProcessGoneEvent);
    expect(t.logic.state.childWebViewState?.error).toEqual({
      url: SITE,
      description: "The embedded browser process stopped.",
    });
    expect(t.contexts().slice(0, 4)).toEqual([
      "child-webview:error:-1009",
      "child-webview:error:5",
      "child-webview:http-error:503",
      "child-webview:render-process-gone:crash",
    ]);
    await t.logic.cleanup();
  });

  it("does nothing for a child error without a child", async () => {
    const t = await setup();
    const initialState = { ...t.logic.state };
    t.viewModel().handleChildWebViewError(
      nativeEvent({ code: 1, url: SITE, description: "x" }),
    );
    expect(t.logic.state).toEqual(initialState);
    await t.logic.cleanup();
  });

  it("opens the failed page in the browser: the child error URL, else the main web view URL", async () => {
    const t = await setup();
    const dashboardUrl = t.logic.state.currentWebViewUrl;
    t.viewModel().openFailedPageInBrowser();
    expect(t.openLink).toHaveBeenLastCalledWith(dashboardUrl);

    t.logic.operations.openUrlInChildWebView(SITE);
    t.viewModel().handleChildWebViewError(
      nativeEvent({
        code: 1,
        url: "https://example.com/failed",
        description: "x",
      }),
    );
    t.viewModel().openFailedPageInBrowser();
    expect(t.openLink).toHaveBeenLastCalledWith("https://example.com/failed");
    expect(t.openLink).toHaveBeenCalledTimes(2);
    await t.logic.cleanup();
  });
});

describe("WelcomeScreenLogic child web view: content script runtime", () => {
  it("shows an error once per page when the runtime cannot load, and reports it once", async () => {
    const t = await setup({ serve: false });
    t.logic.operations.openUrlInChildWebView(SITE);
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state).toMatchObject({
      loadContentScriptState: "error",
      loadContentScriptError: MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE,
      childRuntimeErrorMessage: MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE,
      mobileContentScriptSource: null,
    });
    const reports = () =>
      t
        .contexts()
        .filter(
          (c) => c === "child-webview:sidebar-runtime-source-unavailable",
        );
    expect(reports()).toHaveLength(1);

    t.logic.operations.openUrlInChildWebView(SITE);
    expect(t.logic.state.childRuntimeErrorMessage).toBeNull();
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state.childRuntimeErrorMessage).toBe(
      MOBILE_SIDEBAR_UNAVAILABLE_MESSAGE,
    );
    expect(reports()).toHaveLength(1);
    await t.logic.cleanup();
  });

  it("clears the runtime error when the page opens again and the runtime loads", async () => {
    const t = await setup({ serve: false });
    t.logic.operations.openUrlInChildWebView(SITE);
    await vi.advanceTimersByTimeAsync(50);
    t.fetch.mockImplementation(async (url) =>
      response(
        url.endsWith("manifest.json") ? manifestFor("runtime-1") : SOURCE,
      ),
    );
    t.logic.operations.prepareChildRuntimeForUrl(SITE);
    expect(t.logic.state.childRuntimeErrorMessage).toBeNull();
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state).toMatchObject({
      loadContentScriptState: "success",
      childRuntimeErrorMessage: null,
      mobileContentScriptSource: SOURCE,
    });
    await t.logic.cleanup();
  });

  it("refreshes the runtime for a website only, and checks a ready runtime only when stale", async () => {
    const t = await setup();
    t.logic.operations.refreshMobileContentScriptForChildUrl(
      `${MEMEX}/settings`,
    );
    await t.settle();
    expect(t.fetch).not.toHaveBeenCalled();

    t.logic.operations.refreshMobileContentScriptForChildUrl(SITE);
    await t.settle();
    expect(t.manifestFetches()).toBe(1);
    t.logic.operations.refreshMobileContentScriptForChildUrl(SITE);
    await t.settle();
    expect(t.manifestFetches()).toBe(1);
    await vi.advanceTimersByTimeAsync(16 * 60 * 1000);
    t.logic.operations.refreshMobileContentScriptForChildUrl(SITE);
    await t.settle();
    expect(t.manifestFetches()).toBe(2);
    await t.logic.cleanup();
  });

  it("injects the runtime once per document, with the dev source version, and waits for the UI", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE, {
      savedUrl: "https://example.com/s",
    });
    await vi.advanceTimersByTimeAsync(50);
    expect(runtimeScripts(t)).toHaveLength(0);

    documentStarted(t, "doc-1", "https://evil.example/");
    await t.flush();
    expect(t.logic.state.childDocumentReadyState).toEqual({
      type: MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE,
      url: SITE,
      documentId: "doc-1",
    });
    expect(t.logic.state.childWebViewState?.isRuntimeReady).toBe(false);
    expect(runtimeScripts(t)).toHaveLength(1);
    expect(runtimeScripts(t)[0]).toContain(
      `"dev-source:${t.logic.state.mobileContentScriptSourceKey}"`,
    );
    expect(runtimeScripts(t)[0]).toContain("https://example.com/s");

    documentStarted(t, "doc-1");
    t.viewModel().handleChildWebViewLoadStart({
      nativeEvent: { url: SITE },
    } as unknown as WebViewNavigationEvent);
    await t.flush();
    expect(runtimeScripts(t)).toHaveLength(1);
    documentStarted(t, "doc-2");
    await t.flush();
    expect(runtimeScripts(t)).toHaveLength(2);
    await t.logic.cleanup();
  });

  it("marks a Memex page ready without injecting, and ignores a document of a non-web page", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await vi.advanceTimersByTimeAsync(50);
    t.viewModel().handleChildNavigationStateChange({
      url: "ftp://files.example/a",
    } as WebViewNavigation);
    documentStarted(t, "doc-0");
    expect(t.logic.state.childDocumentReadyState).toBeNull();

    t.viewModel().handleChildNavigationStateChange({
      url: `${MEMEX}/settings`,
    } as WebViewNavigation);
    documentStarted(t, "doc-1");
    await t.flush();
    expect(t.logic.state.childDocumentReadyState?.documentId).toBe("doc-1");
    expect(t.logic.state.childWebViewState?.isRuntimeReady).toBe(true);
    expect(runtimeScripts(t)).toHaveLength(0);
    await t.logic.cleanup();
  });

  it("retries a missing source at most once every five seconds, for websites only", async () => {
    const t = await setup({ serve: false });
    const { injectMobileContentScriptIntoChildWebView: inject } =
      t.logic.operations;
    inject(`${MEMEX}/settings`, "d");
    inject(undefined, "d");
    inject("ftp://a.example/", "d");
    await t.settle();
    expect(t.fetch).not.toHaveBeenCalled();

    inject(SITE, "d");
    inject(SITE, "d");
    await t.settle();
    expect(t.manifestFetches()).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    inject(SITE, "d");
    await t.settle();
    expect(t.manifestFetches()).toBe(2);
    expect(t.child()).toEqual([]);
    await t.logic.cleanup();
  });

  it("stops the runtime for a document after a bridge error, until a new document starts", async () => {
    const t = await setup();
    await openWithRuntime(t);
    send(t, { type: MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE });
    expect(t.logic.state.childWebViewState?.isRuntimeReady).toBe(true);

    send(t, {
      type: MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
      error: "boot failed",
    });
    expect(t.logic.state.childWebViewState?.isRuntimeReady).toBe(false);
    expect(t.contexts()).toContain("child-webview:sidebar-runtime-boot");
    send(t, { type: MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE });
    expect(t.logic.state.childWebViewState?.isRuntimeReady).toBe(false);
    documentStarted(t, "doc-1");
    await t.flush();
    expect(runtimeScripts(t)).toHaveLength(1);

    documentStarted(t, "doc-2");
    await t.flush();
    expect(runtimeScripts(t)).toHaveLength(2);
    await t.logic.cleanup();
  });

  it("sends the navigation state and the selector scroll once the page helper is ready", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE, { selectorId: "sel-1" });
    await vi.advanceTimersByTimeAsync(50);
    send(t, { type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE });
    expect(t.scriptsFor("child")).toEqual([]);

    documentStarted(t, "doc-1");
    await t.flush();
    send(t, { type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE });
    const scripts = t.scriptsFor("child");
    expect(scripts).toHaveLength(3);
    expect(scripts[1]).toContain(
      JSON.stringify({
        type: "MEMEX_MOBILE_BROWSER_NAVIGATION_STATE",
        url: SITE,
        canGoBack: true,
        canGoForward: false,
      }),
    );
    expect(scripts[2]).toContain("scroll-to-selector:sel-1");
    expect(t.logic.state.childWebViewState?.selectorId).toBeUndefined();
    expect(t.scriptsFor("sidebar")).toEqual([]);
    await t.logic.cleanup();
  });
});
