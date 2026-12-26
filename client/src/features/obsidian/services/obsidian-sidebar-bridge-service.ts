import type { MemexSidebarHostMessage } from "../utils/sidebar-iframe-bridge";
import { isMemexSidebarIframeMessage } from "../utils/sidebar-iframe-bridge";
import type {
  ObsidianSidebarBridgeConnection,
  ObsidianSidebarBridgeOptions,
  ObsidianSidebarBridgeServiceInterface,
} from "../types";

const DEFAULT_READY_TIMEOUT_MS = 15000;

type ObsidianSidebarBridgeServiceDependencies = {
  window: Window;
};

export class ObsidianSidebarBridgeService implements ObsidianSidebarBridgeServiceInterface {
  constructor(
    private readonly deps: ObsidianSidebarBridgeServiceDependencies,
  ) {}

  createConnection(
    options: ObsidianSidebarBridgeOptions,
  ): ObsidianSidebarBridgeConnection {
    const { deps } = this;
    let iframe: HTMLIFrameElement | null = null;
    let readyTimeout: number | null = null;
    let isReady = false;
    let hasLoaded = false;

    function attach(node: HTMLIFrameElement): void {
      iframe = node;
      deps.window.addEventListener("message", handleMessage);
    }

    function detach(): void {
      deps.window.removeEventListener("message", handleMessage);
      clearReadyTimeout();
      iframe = null;
      isReady = false;
      hasLoaded = false;
    }

    function handleIframeLoad(): boolean {
      // A document can send ready before its own load event. That load does
      // not replace the document, so the connection stays ready.
      const completesReadyDocument = isReady && !hasLoaded;
      hasLoaded = true;
      if (completesReadyDocument) return false;
      isReady = false;
      clearReadyTimeout();
      readyTimeout = deps.window.setTimeout(() => {
        readyTimeout = null;
        if (!isReady) {
          options.onReadyTimeout();
        }
      }, options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
      return true;
    }

    function ready(): boolean {
      return isReady;
    }

    function postMessage(message: MemexSidebarHostMessage): void {
      iframe?.contentWindow?.postMessage(message, options.iframeOrigin);
    }

    function clearReadyTimeout(): void {
      if (readyTimeout != null) {
        deps.window.clearTimeout(readyTimeout);
        readyTimeout = null;
      }
    }

    function handleMessage(event: MessageEvent): void {
      if (
        event.origin !== options.iframeOrigin ||
        event.source !== iframe?.contentWindow ||
        !isMemexSidebarIframeMessage(event.data)
      ) {
        return;
      }

      const message = event.data;

      if (message.type === "memex:iframe:ready") {
        if (message.bridgeVersion !== options.bridgeVersion) {
          isReady = false;
          clearReadyTimeout();
          options.onBridgeVersionMismatch(message);
          return;
        }

        // A second ready without a load between them comes from a new document.
        if (isReady) hasLoaded = false;
        isReady = true;
        clearReadyTimeout();
        options.onReady();
        return;
      }

      switch (message.type) {
        case "memex:iframe:request-auth":
          options.onRequestAuth();
          return;
        case "memex:iframe:open-external-url":
          options.onOpenExternalUrl(message.url);
          return;
        case "memex:iframe:native-action":
          options.onNativeAction?.(message);
          return;
        case "memex:iframe:telemetry":
          options.onTelemetry?.(message);
          return;
      }
    }

    return { attach, detach, handleIframeLoad, ready, postMessage };
  }
}
