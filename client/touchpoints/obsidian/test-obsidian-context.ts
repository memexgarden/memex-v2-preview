import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
  type MemexSidebarHostMessage,
} from "@/features/obsidian/utils/sidebar-iframe-bridge";

/** A runtime context without a backend, which counts its lifecycle calls. */
export function createFakeContext(onDispose?: () => void) {
  const listeners = new Set<() => void>();
  let initialized = 0;
  let cleanedUp = 0;
  let disposed = 0;

  const globalLogic = {
    state: {
      colorTheme: "dark" as "light" | "dark",
      hasAuthSession: false,
      user: null as { id: string } | null,
      contentEntities: {},
      referencesByContentEntityId: {},
    },
    plugins: {
      tags: {
        cacheTagEntities: () => undefined,
      },
    },
    initialize: async () => {
      initialized += 1;
    },
    cleanup: async () => {
      cleanedUp += 1;
    },
    applyHostColorTheme: (theme: "light" | "dark") => {
      globalLogic.state = { ...globalLogic.state, colorTheme: theme };
      for (const listener of listeners) {
        listener();
      }
    },
    addContentEntitiesToCache: () => undefined,
    replaceContentEntityCache: () => undefined,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  const context = {
    globalLogic,
    bgModules: {
      auth: {
        refreshIdToken: async (): Promise<AuthSessionPayload | null> => null,
        completeOAuthFromCallbackUrl: async () => undefined,
        confirmAuth: async () => undefined,
      },
      errorHandling: { events: { emitDetached: () => undefined } },
    },
    services: {
      logger: {
        debug: () => undefined,
        info: () => undefined,
        warn: () => undefined,
        error: () => undefined,
      },
      icons: {},
      runtimeConfig: {
        isEmulator: false,
        publicOrigin: "https://memex.garden",
        apiBaseUrl: "https://memex.garden/api/v1",
        storageBaseUrl: "https://memex.garden/api/v1/storage",
        publicImageFunctionBaseUrl: "https://memex.garden/api/v1/functions",
        mediaBaseUrl: "https://memex.garden/media",
      },
    },
    events: {},
    uiCapabilities: {},
  };

  return {
    context,
    setGlobalState: (patch: Partial<typeof globalLogic.state>) => {
      globalLogic.state = { ...globalLogic.state, ...patch };
      for (const listener of listeners) {
        listener();
      }
    },
    disposeContext: () => {
      disposed += 1;
      onDispose?.();
    },
    counts: () => ({
      initialized,
      cleanedUp,
      disposed,
      listenerCount: listeners.size,
    }),
  };
}

/** Loads a stand-in page in the iframe and lists the sessions that it receives. */
export function connectPage(iframe: HTMLIFrameElement): Array<string | null> {
  const received: Array<string | null> = [];
  const page = {
    postMessage: (message: MemexSidebarHostMessage) => {
      if (message.type === "memex:host:auth-session")
        received.push(message.session?.accessToken ?? null);
    },
  };
  Object.defineProperty(iframe, "contentWindow", { value: page });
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
  return received;
}
