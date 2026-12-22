import type {
  WebViewNavigation,
  WebViewNavigationEvent,
} from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
  MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH } from "@app/common/features/mobile-browser/page-bridge-protocol";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./welcome-screen-test-setup";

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
const response = (body: unknown, ok = true) => ({
  ok,
  status: ok ? 200 : 500,
  json: async () => body,
  text: async () => String(body),
});

/** The real cache reads the runtime through the mobileContentScript service. */
async function setup() {
  const t = await setupWelcomeScreenTest({ initialize: false });
  // The handler that the Logic gives the hardware back button.
  let pressBack = () => false;
  vi.spyOn(
    t.app.services.nativeInteraction,
    "subscribeToHardwareBackPress",
  ).mockImplementation((handler) => {
    pressBack = handler;
    return () => undefined;
  });
  await t.logic.initialize();
  const runtime = { version: "runtime-1", gate: null as Promise<void> | null };
  const fetch = vi
    .spyOn(t.app.services.mobileContentScript, "fetch")
    .mockImplementation(async (url) => {
      if (url.endsWith("manifest.json")) {
        return response(manifestFor(runtime.version));
      }
      if (url === URLS[2] || url === URLS[3]) await runtime.gate;
      return response(SOURCES[URLS.indexOf(url)] ?? "");
    });
  const captureError = vi.spyOn(t.app.services.errorHandling, "captureError");
  const captureMessage = vi.spyOn(
    t.app.services.errorHandling,
    "captureMessage",
  );
  const holdChunks = () => {
    let release = () => {};
    runtime.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return release;
  };
  return {
    ...t,
    runtime,
    fetch,
    captureError,
    captureMessage,
    holdChunks,
    pressBack: () => pressBack(),
    settle: () => vi.advanceTimersByTimeAsync(0),
    child: () => t.webViewCalls.filter((call) => call.surface === "child"),
  };
}
type Test = Awaited<ReturnType<typeof setup>>;

const send = (t: Test, data: unknown, url = SITE) =>
  t.viewModel().handleChildWebViewMessage(webViewMessage(url, data));
const chunkRequest = (
  requestId: string,
  chunkIds = ["chunk-a", "chunk-b"],
) => ({
  type: MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
  requestId,
  runtimeVersion: "runtime-1",
  chunkIds,
});
const report = (message: string, extra: object = {}) => ({
  type: MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
  kind: "message",
  message,
  ...extra,
});
const uiReady = { type: MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE };
const loadStart = (url: string) =>
  ({ nativeEvent: { url } }) as unknown as WebViewNavigationEvent;
const isRuntimeReady = (t: Test) =>
  t.logic.state.childWebViewState?.isRuntimeReady;

async function openWithRuntime(t: Test) {
  t.logic.operations.openUrlInChildWebView(SITE);
  await vi.advanceTimersByTimeAsync(50);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("WelcomeScreenLogic child web view: message router", () => {
  it("ignores messages without a child, too long, not valid, or of a type only Memex pages may send", async () => {
    const t = await setup();
    send(t, uiReady);
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    const openedState = { ...t.logic.state };
    send(t, "{not json");
    send(t, {
      ...uiReady,
      pad: "x".repeat(MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH),
    });
    send(t, { type: MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE, url: `${MEMEX}/a` });
    send(t, { type: "UNKNOWN" });
    expect(t.logic.state).toEqual(openedState);
    expect(t.webViewCalls).toEqual([]);

    send(t, uiReady);
    expect(isRuntimeReady(t)).toBe(true);
    await t.logic.cleanup();
  });

  it("on Android takes page helper messages only from the page's origin, as navigation reports it", async () => {
    const t = await setup();
    Object.assign(t.app.services.nativeRuntime, { platform: "android" });
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    send(t, uiReady, "https://ads.example/frame");
    send(t, uiReady, "not a url");
    expect(isRuntimeReady(t)).toBe(false);
    send(t, uiReady, "https://example.com/other");
    expect(isRuntimeReady(t)).toBe(true);

    t.viewModel().handleChildWebViewLoadStart(
      loadStart("https://other.example/b"),
    );
    send(t, uiReady, SITE);
    expect(isRuntimeReady(t)).toBe(false);
    send(t, uiReady, "https://other.example/c");
    expect(isRuntimeReady(t)).toBe(true);
    await t.logic.cleanup();
  });

  it("goes back or forward on a navigation command from the page", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    t.viewModel().handleChildNavigationStateChange({
      url: `${SITE}/2`,
      canGoBack: true,
    } as WebViewNavigation);
    const command = (name: string) => ({
      type: MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
      command: name,
    });
    send(t, command("forward"));
    send(t, command("back"));
    expect(t.child().map((call) => call.method)).toEqual([
      "injectJavaScript",
      "goForward",
      "goBack",
    ]);
    await t.logic.cleanup();
  });

  it("asks the page to close an open overlay before going back with the hardware button", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    send(t, {
      type: MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
      hasOpenOverlay: true,
    });
    expect(t.pressBack()).toBe(true);
    expect(t.logic.state.childWebViewState).not.toBeNull();
    expect(t.scriptsFor("child")).toHaveLength(1);
    expect(t.scriptsFor("child")[0]).toContain(
      MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
    );

    t.viewModel().handleChildWebViewLoadStart(loadStart(SITE));
    expect(t.pressBack()).toBe(true);
    expect(t.logic.state.childWebViewState).toBeNull();
    await t.logic.cleanup();
  });

  it("reports page errors as yellow, adds the context, and passes at most ten a minute", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    send(
      t,
      report("boom", {
        kind: "error",
        name: "TypeError",
        stack: "stack-1",
        context: "ctx",
        errorClass: "red",
      }),
    );
    const [error, options] = t.captureError.mock.calls[0] ?? [];
    expect(error).toMatchObject({
      name: "TypeError",
      message: "boom",
      stack: "stack-1",
    });
    expect(options).toEqual({
      context: "child-webview:sidebar-runtime:ctx",
      errorClass: "yellow",
    });

    for (let index = 0; index < 12; index++) send(t, report(`m${index}`));
    expect(t.captureMessage.mock.calls).toHaveLength(9);
    expect(t.captureMessage).toHaveBeenLastCalledWith("m8", {
      context: "child-webview:sidebar-runtime",
    });
    send(t, {
      type: MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
      error: "late",
    });
    expect(t.captureError).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    send(t, report("again"));
    expect(t.captureMessage).toHaveBeenLastCalledWith("again", {
      context: "child-webview:sidebar-runtime",
    });
    await t.logic.cleanup();
  });
});

describe("WelcomeScreenLogic child web view: drawer chunks", () => {
  it("loads the chunks the page asked for and injects them into the child", async () => {
    const t = await setup();
    await openWithRuntime(t);
    send(t, chunkRequest("r1"));
    send(t, {
      ...chunkRequest("r2", ["chunk-a"]),
      runtimeVersion: "dev-source:k",
    });
    await t.settle();
    const scripts = t.scriptsFor("child");
    expect(scripts).toHaveLength(2);
    const forRequest = (id: string) =>
      scripts.find((script) => script.includes(`const requestId = "${id}"`));
    expect(forRequest("r1")).toContain("chunkA();\nchunkB();");
    expect(forRequest("r2")).toContain('"dev-source:k"');
    expect(forRequest("r2")).toContain("chunkA();");
    expect(forRequest("r2")).not.toContain("chunkB();");
    expect(t.child()).toHaveLength(2);
    await t.logic.cleanup();
  });

  it("tells the page about an unknown chunk and a failed download, and reports the failure", async () => {
    const t = await setup();
    await openWithRuntime(t);
    send(t, chunkRequest("r1", ["nope"]));
    await t.settle();
    expect(t.scriptsFor("child")[0]).toContain("has no chunk nope");

    t.fetch.mockImplementation(async () => response("", false));
    t.runtime.version = "runtime-1";
    send(t, chunkRequest("r2", ["chunk-b"]));
    await t.settle();
    expect(t.scriptsFor("child")[1]).toContain(
      "Mobile sidebar script fetch failed: 500",
    );
    expect(t.captureError.mock.calls.map(([, o]) => o?.context)).toContain(
      "child-webview:sidebar-runtime-chunks-load",
    );
    await t.logic.cleanup();
  });

  it("allows four open chunk requests for a document and frees a slot when one ends", async () => {
    const t = await setup();
    await openWithRuntime(t);
    const release = t.holdChunks();
    for (const id of ["r1", "r2", "r3", "r4", "r5"]) send(t, chunkRequest(id));
    await t.settle();
    expect(t.scriptsFor("child")).toHaveLength(1);
    expect(t.scriptsFor("child")[0]).toContain(
      "Too many chunk requests at once",
    );
    expect(t.scriptsFor("child")[0]).toContain('"r5"');

    release();
    await t.settle();
    expect(t.scriptsFor("child")).toHaveLength(5);
    send(t, chunkRequest("r6"));
    await t.settle();
    expect(t.scriptsFor("child")).toHaveLength(6);
    expect(t.scriptsFor("child")[5]).toContain("chunkA();");
    await t.logic.cleanup();
  });

  it("drops a chunk result when the document changes, the child closes or the Logic cleans up", async () => {
    const t = await setup();
    await openWithRuntime(t);
    const release = t.holdChunks();
    send(t, chunkRequest("r1"));
    t.viewModel().handleChildWebViewLoadStart(loadStart(`${SITE}/2`));
    send(t, chunkRequest("r2"));
    t.logic.operations.closeChildWebView();
    t.logic.operations.openUrlInChildWebView(SITE);
    send(t, chunkRequest("r3"));
    await t.logic.cleanup();
    release();
    await t.settle();
    expect(t.scriptsFor("child")).toEqual([]);
  });
});

describe("WelcomeScreenLogic child web view: runtime cache", () => {
  it("keeps the runtime a page holds when a new version arrives, and reads the new one on the next open", async () => {
    const t = await setup();
    await openWithRuntime(t);
    t.runtime.version = "runtime-2";
    await t.app.background.mobileContentScriptCache.refreshIfStale("manual");
    await t.settle();
    expect(t.logic.state.mobileContentScriptManifestRuntimeVersion).toBe(
      "runtime-1",
    );

    t.logic.operations.closeChildWebView();
    await t.settle();
    expect(t.logic.state.mobileContentScriptSource).toBeNull();
    t.logic.operations.openUrlInChildWebView(SITE);
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state).toMatchObject({
      mobileContentScriptSource: SOURCE,
      mobileContentScriptManifestRuntimeVersion: "runtime-2",
    });
    await t.logic.cleanup();
  });

  it("checks for a new runtime every 15 seconds in development until cleanup", async () => {
    const t = await setup();
    await openWithRuntime(t);
    const manifests = () =>
      t.fetch.mock.calls.filter(([url]) => url.endsWith("manifest.json"))
        .length;
    const before = manifests();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(manifests()).toBe(before + 1);
    await t.logic.cleanup();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(manifests()).toBe(before + 1);
  });

  it("stops loading the runtime when the Logic cleans up while the network waits", async () => {
    const t = await setup();
    let fail = (_error: Error) => {};
    t.fetch.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    t.logic.operations.openUrlInChildWebView(SITE);
    await vi.advanceTimersByTimeAsync(50);
    await t.logic.cleanup();
    const stateAfterCleanup = { ...t.logic.state };
    fail(new Error("offline"));
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state).toEqual(stateAfterCleanup);
    expect(t.logic.state.loadContentScriptState).toBe("running");
    expect(t.logic.state.childRuntimeErrorMessage).toBeNull();
  });
});
