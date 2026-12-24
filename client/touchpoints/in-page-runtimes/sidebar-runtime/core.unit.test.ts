// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
  MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
} from "@/features/mobile-browser/ui/mobile-browser-messages";
import {
  ensureSidebarChunkRegistry,
  type SidebarChunkRegistryGlobal,
} from "./chunk-loader";
import { main } from "./core";
import type { MobileRuntimeGlobal } from "./runtime-globals";

// The build makes these styles.
vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => {},
}));
// In the built script the registry loads this chunk through the app.
vi.mock("./drawer", () => ({
  bootPageHelperTools: () =>
    (globalThis as SidebarChunkRegistryGlobal).__memexSidebarChunks!.import(
      "drawer",
    ),
}));

let messages: { type: string; requestId?: string; context?: string }[] = [];
const ofType = (type: string) =>
  messages.filter((message) => message.type === type);

async function startPageHelper() {
  const registry = ensureSidebarChunkRegistry();
  main();
  const request = await vi.waitFor(() => {
    const [sent] = ofType(MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE);
    expect(sent, JSON.stringify(messages)).toBeDefined();
    return sent;
  });
  return { registry, requestId: request.requestId! };
}

beforeEach(() => {
  messages = [];
  vi.stubGlobal("ReactNativeWebView", {
    postMessage: (message: string) => messages.push(JSON.parse(message)),
  });
});
afterEach(async () => {
  window.dispatchEvent(new Event("pagehide"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  vi.unstubAllGlobals();
});

it("reports no error when the user leaves the page while its tools load", async () => {
  await startPageHelper();

  window.dispatchEvent(new Event("pagehide"));
  await vi.waitFor(() =>
    expect(globalThis).not.toHaveProperty("__memexSidebarChunks"),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(ofType(MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE)).toEqual([]);
});

it("reports page tools that do not load on the open page, once", async () => {
  const { registry, requestId } = await startPageHelper();

  registry.failRequest(requestId, "offline");

  await vi.waitFor(() =>
    expect(
      ofType(MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE).map(
        ({ context }) => context,
      ),
    ).toEqual(["mobile-page-helper:page-tools-load"]),
  );
});

it("shows its bar again when Back restores the page before the page tools have closed", async () => {
  const { registry, requestId } = await startPageHelper();
  const toolsClosed = Promise.withResolvers<void>();
  registry.define("drawer", () => {
    (globalThis as MobileRuntimeGlobal).__memexSidebarRuntimeStage1!.pageTools =
      { cleanup: () => toolsClosed.promise } as never;
  });
  registry.completeRequest(requestId);
  const bar = () => document.getElementById("memex-sidebar-runtime-core-host");
  const isToolsStageUp = () =>
    (globalThis as MobileRuntimeGlobal).__memexSidebarRuntimeStage1?.pageTools;
  await vi.waitFor(() => expect(isToolsStageUp()).toBeTruthy());

  // The browser freezes the page here. Back restores it, and the app injects
  // the script again before the page tools have closed.
  window.dispatchEvent(new Event("pagehide"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const closingBar = bar();
  messages = [];
  ensureSidebarChunkRegistry();
  main();
  toolsClosed.resolve();

  await vi.waitFor(() =>
    expect(ofType(MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE)).toHaveLength(1),
  );
  await vi.waitFor(() => expect(closingBar?.isConnected).toBe(false));
  expect(bar()).not.toBeNull();
  expect(ofType(MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE)).toEqual([]);
});
