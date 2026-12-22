import { afterEach, describe, expect, it, vi } from "vitest";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import type { WebExtensionBackgroundRemoteInterface } from "./types";
import { WebExtensionBackgroundLogic } from "./web-extension-background-logic";

/** The background module behind the extension's RPC transport, called from tab 42. */
function setup() {
  installFakeChromeRuntime({ callingTabId: 42 });
  const openedUrls: string[] = [];
  const elementRequests: unknown[] = [];
  const logic = new WebExtensionBackgroundLogic({
    ...({} as BackgroundModuleDeps),
    navigationService: {
      getRuntimeUrl: (path) => `chrome-extension://memex/${path}`,
      openTab: async (url) => void openedUrls.push(url),
    },
    pageElementService: {
      notifyWhenCustomElementDefined: async (args) =>
        void elementRequests.push(args),
    },
  });
  const transport = new WebExtensionRpcTransport({});
  createRpcServer(transport, { webExtension: logic } as never);
  const client = createRpcClient<{
    webExtension: WebExtensionBackgroundRemoteInterface;
  }>(transport);
  return { webExtension: client.webExtension, openedUrls, elementRequests };
}

afterEach(() => vi.unstubAllGlobals());

describe("WebExtensionBackgroundLogic over RPC", () => {
  it("opens the options page with the query and the hash", async () => {
    const { webExtension, openedUrls } = setup();
    await webExtension.openOptionsPage({
      queryParameters: { page: "auth" },
      hash: "/login",
    });
    await webExtension.openTab({ url: "https://example.com" });
    expect(openedUrls).toEqual([
      "chrome-extension://memex/options.html?page=auth#/login",
      "https://example.com",
    ]);
  });

  // Known fault: the remote function is an arrow function, so it reads
  // `rpcContext` from the Logic and not from the receiver of the RPC call.
  it.fails("tells the calling tab about a custom element", async () => {
    const { webExtension, elementRequests } = setup();
    await webExtension.notifyWhenCustomElementDefined({
      tagName: "shreddit-post",
      eventName: "ready",
    });
    expect(elementRequests).toEqual([
      { tabId: 42, tagName: "shreddit-post", eventName: "ready" },
    ]);
  });
});
