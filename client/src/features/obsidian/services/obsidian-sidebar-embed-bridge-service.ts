import {
  OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
  isMemexSidebarHostMessage,
  type MemexSidebarHostMessage,
} from "../utils/sidebar-iframe-bridge";
import type { ObsidianSidebarEmbedBridgeServiceInterface } from "./types";

/** The hosted dashboard's side of the bridge to the Obsidian sidebar that frames it. */
export class ObsidianSidebarEmbedBridgeService implements ObsidianSidebarEmbedBridgeServiceInterface {
  constructor(private readonly deps: { window: Window }) {}
  installOpenExternalUrlBridge(): () => void {
    const originalWindowOpen = this.deps.window.open.bind(this.deps.window);
    this.deps.window.open = ((
      url?: string | URL,
      target?: string,
      features?: string,
    ) => {
      if (url == null) {
        return originalWindowOpen(url, target, features);
      }
      const resolvedUrl = this.resolveExternalUrl(String(url));
      if (resolvedUrl == null || this.deps.window.parent === this.deps.window) {
        return originalWindowOpen(url, target, features);
      }
      this.deps.window.parent.postMessage(
        {
          type: "memex:iframe:open-external-url",
          bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
          url: resolvedUrl,
        },
        "*",
      );
      return null;
    }) as Window["open"];
    return () => {
      this.deps.window.open = originalWindowOpen;
    };
  }
  listenForHostMessages(
    listener: (message: MemexSidebarHostMessage) => void,
  ): () => void {
    const handleMessage = (event: MessageEvent): void => {
      if (
        event.source !== this.deps.window.parent ||
        !isMemexSidebarHostMessage(event.data)
      ) {
        return;
      }
      listener(event.data);
    };
    this.deps.window.addEventListener("message", handleMessage);
    return () => this.deps.window.removeEventListener("message", handleMessage);
  }
  notifyReady(): void {
    if (this.deps.window.parent === this.deps.window) {
      return;
    }
    this.deps.window.parent.postMessage(
      {
        type: "memex:iframe:ready",
        bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
      },
      "*",
    );
  }
  scheduleNextFrame(callback: () => void): void {
    this.deps.window.requestAnimationFrame(callback);
  }
  private resolveExternalUrl(url: string): string | null {
    try {
      const resolved = new URL(url, this.deps.window.location.href);
      if (resolved.protocol !== "https:" && resolved.protocol !== "http:") {
        return null;
      }
      return resolved.toString();
    } catch {
      return null;
    }
  }
}
