// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import {
  MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
} from "@/features/mobile-browser/ui/mobile-browser-messages";
import { ensureSidebarChunkRegistry } from "./chunk-loader";
import { main } from "./core";
import type { MobileRuntimeGlobal } from "./runtime-globals";

// The build makes these styles.
vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => {},
}));

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The app puts its script into the page. */
function injectPageHelper() {
  ensureSidebarChunkRegistry();
  main();
}

it("shows Memex again when Back restores a page that was frozen while its page tools closed", async () => {
  const messages: { type: string }[] = [];
  vi.stubGlobal("ReactNativeWebView", {
    postMessage: (message: string) => messages.push(JSON.parse(message)),
  });
  onTestFinished(async () => {
    await (globalThis as MobileRuntimeGlobal).__memex_cleanup?.();
    vi.unstubAllGlobals();
  });
  const ofType = (type: string) =>
    messages.filter((message) => message.type === type);
  const host = () =>
    document.querySelector(
      "#memex-in-page-ui-host, #memex-sidebar-runtime-core-host",
    );
  injectPageHelper();
  await vi.waitFor(
    () =>
      expect(document.querySelector("#memex-in-page-ui-host")).not.toBeNull(),
    20_000,
  );
  // The page tools bind their shortcuts after they show.
  await new Promise((resolve) => setTimeout(resolve, 200));
  const firstHost = host();
  messages.length = 0;

  window.dispatchEvent(new Event("pagehide"));
  // The browser freezes the page: started Promise steps still run, but no new
  // task does until Back restores it.
  for (let step = 0; step < 500; step += 1) await Promise.resolve();
  injectPageHelper();

  await vi.waitFor(() =>
    expect(ofType(MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE)).toHaveLength(1),
  );
  await vi.waitFor(() => expect(firstHost?.isConnected).toBe(false));
  await nextTask();
  expect(host()).not.toBeNull();
  expect(ofType(MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE)).toEqual([]);
}, 40_000);
