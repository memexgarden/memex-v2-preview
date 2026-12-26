import { onTestFinished, vi } from "vitest";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ObsidianSidebarBridgeService } from "@/features/obsidian/services/obsidian-sidebar-bridge-service";
import {
  OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
  type MemexSidebarHostMessage,
} from "@/features/obsidian/utils/sidebar-iframe-bridge";
import { ObsidianRuntime } from "./runtime";

/**
 * The app context that the plugin shows its sidebar with: real Logic, Storage
 * and events over a test database. Only the auth Service has a double.
 */
export async function setupObsidianTestApp(
  options?: Parameters<typeof setupSharedReadApp>[0],
) {
  const app = await setupSharedReadApp(options);
  stubDomGlobals();
  // React finishes an unmount in a later task, which still needs the page.
  onTestFinished(() => new Promise((resolve) => setTimeout(resolve)));
  const { globalLogic, services, storage } = app;
  const readSession = vi.fn(services.auth.refreshIdToken);
  services.auth.refreshIdToken = readSession;
  const context: OptionsContextType = {
    services: app.uiServices,
    bgModules: app.bgModules,
    globalLogic,
    events: globalLogic.events,
    uiCapabilities: createAppUICapabilities(),
    storage: { contentViewerFiles: storage.contentViewerFiles },
    get globalState() {
      return globalLogic.state;
    },
  };
  return {
    ...app,
    context,
    /** The auth Service call that gives a session to the sidebar page. */
    readSession,
    switchAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

export type ObsidianTestApp = Awaited<ReturnType<typeof setupObsidianTestApp>>;

export function createTestRuntime(
  setupContext: () => Promise<OptionsContextType>,
) {
  const disposeContext = vi.fn();
  const runtime = new ObsidianRuntime({
    externalUrls: { openWithAnchor: () => true, openInHost: async () => true },
    pendingSignIn: { start: () => "sign-in-id", take: () => true },
    sidebarBaseUrl: "https://memex.garden",
    sidebarBridge: new ObsidianSidebarBridgeService({ window }),
    initialTheme: "dark",
    setupContext,
    disposeContext,
  });
  onTestFinished(() => runtime.dispose());
  return { runtime, disposeContext };
}

/** Puts a stand-in page in the iframe and lists the messages that it gets. */
export function connectPage(iframe: HTMLIFrameElement) {
  const posted: MemexSidebarHostMessage[] = [];
  const page = {
    postMessage: (message: MemexSidebarHostMessage) => {
      posted.push(message);
    },
  };
  Object.defineProperty(iframe, "contentWindow", {
    value: page,
    configurable: true,
  });
  return {
    posted,
    /** The access token of each session message, or null for a sign-out. */
    tokens: () =>
      posted.flatMap((message) =>
        message.type === "memex:host:auth-session"
          ? [message.session?.accessToken ?? null]
          : [],
      ),
    sendReady: () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://memex.garden",
          source: iframe.contentWindow,
          data: {
            type: "memex:iframe:ready",
            bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
          },
        }),
      );
    },
  };
}

export function createDeferred<T = void>() {
  return Promise.withResolvers<T>();
}

export function withToken(
  session: AuthSessionPayload,
  accessToken: string,
): AuthSessionPayload {
  return { ...session, accessToken };
}

/** The database needs the Node environment, so the page classes come here. */
function stubDomGlobals(): void {
  const page = window as Window & {
    happyDOM?: { settings: { disableIframePageLoading: boolean } };
  };
  if (page.happyDOM) page.happyDOM.settings.disableIframePageLoading = true;
  for (const name of [
    "HTMLElement",
    "HTMLIFrameElement",
    "HTMLDivElement",
    "Element",
    "Node",
    "ShadowRoot",
    "MouseEvent",
    "KeyboardEvent",
    "MessageEvent",
    "Event",
    "CustomEvent",
    "DOMRect",
    "MutationObserver",
    "ResizeObserver",
    "IntersectionObserver",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "matchMedia",
  ]) {
    vi.stubGlobal(name, Reflect.get(page, name));
  }
}
