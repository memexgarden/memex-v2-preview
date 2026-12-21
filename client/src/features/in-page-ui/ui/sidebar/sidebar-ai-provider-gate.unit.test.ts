import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { SidebarLogicDependencies } from "./logic-state";
import { shouldBlockSidebarAgentChatEffect } from "./sidebar-ai-provider-gate";

type GateDeps = Pick<
  SidebarLogicDependencies,
  "globalLogic" | "bgModules" | "events"
>;

function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeDeps(options: {
  settingsLoadState?: "pristine" | "running" | "success" | "error";
  aiProviderConnectionsLoadState?: "pristine" | "running" | "success" | "error";
  aiProviderConnections?: Array<{ status: string }>;
  refreshDeferredSettings?: () => Promise<void>;
}) {
  const showFullScreenOverlay = vi.fn();
  const emitUiEvent = vi.fn();
  const captureError = vi.fn();

  const settingsState: {
    settingsLoadState: string;
    settingsLoadError: string | null;
    aiProviderConnectionsLoadState: string;
    aiProviderConnectionsLoadError: string | null;
    settings?: {
      aiChat: {
        config: {
          aiProviderConnections: Array<{ status: string }>;
        };
      };
    };
  } = {
    settingsLoadState: options.settingsLoadState ?? "pristine",
    settingsLoadError: null,
    aiProviderConnectionsLoadState:
      options.aiProviderConnectionsLoadState ?? "pristine",
    aiProviderConnectionsLoadError: null,
    settings:
      options.aiProviderConnections != null
        ? {
            aiChat: {
              config: {
                aiProviderConnections: options.aiProviderConnections,
              },
            },
          }
        : undefined,
  };

  const refreshDeferredSettings = vi.fn(async () => {
    await options.refreshDeferredSettings?.();
  });

  const deps = {
    globalLogic: {
      state: { loadState: "success", loadError: null },
      plugins: {
        settings: {
          get state() {
            return settingsState;
          },
          refreshDeferredSettings,
        },
      },
      showFullScreenOverlay,
    },
    bgModules: {
      errorHandling: {
        events: {
          emitDetached: captureError,
        },
      },
    },
    events: {
      emitDetached: emitUiEvent,
    },
  } as unknown as GateDeps;

  return {
    deps,
    settingsState,
    refreshDeferredSettings,
    showFullScreenOverlay,
    emitUiEvent,
    captureError,
  };
}

describe("shouldBlockSidebarAgentChatEffect", () => {
  it("waits for deferred provider connections, shows AI setup, and blocks Ask when unconnected", async () => {
    const refreshGate = createDeferred();
    const ctx = makeDeps({
      settingsLoadState: "success",
      aiProviderConnectionsLoadState: "running",
      aiProviderConnections: [],
      refreshDeferredSettings: async () => {
        await refreshGate.promise;
        ctx.settingsState.aiProviderConnectionsLoadState = "success";
      },
    });

    const controller = new AbortController();
    const checkPromise = Effect.runPromise(
      shouldBlockSidebarAgentChatEffect(ctx.deps, controller.signal),
    );
    await Promise.resolve();

    expect(ctx.refreshDeferredSettings).toHaveBeenCalledTimes(1);
    expect(ctx.showFullScreenOverlay).not.toHaveBeenCalled();

    refreshGate.resolve();
    const blocked = await checkPromise;

    expect(blocked).toBe(true);
    expect(ctx.showFullScreenOverlay).toHaveBeenCalledWith(
      "ai-subscription-setup",
      undefined,
      "document-body",
      false,
      true,
      true,
    );
    expect(ctx.captureError).not.toHaveBeenCalled();
  });

  it("allows Ask without showing setup when a connected AI provider is loaded", async () => {
    const ctx = makeDeps({
      settingsLoadState: "success",
      aiProviderConnectionsLoadState: "success",
      aiProviderConnections: [{ status: "connected" }],
    });

    const blocked = await Effect.runPromise(
      shouldBlockSidebarAgentChatEffect(ctx.deps, new AbortController().signal),
    );

    expect(blocked).toBe(false);
    expect(ctx.refreshDeferredSettings).not.toHaveBeenCalled();
    expect(ctx.showFullScreenOverlay).not.toHaveBeenCalled();
  });

  it("stops without showing setup or capturing an error when aborted while loading", async () => {
    const refreshGate = createDeferred();
    const ctx = makeDeps({
      settingsLoadState: "success",
      aiProviderConnectionsLoadState: "running",
      refreshDeferredSettings: async () => {
        await refreshGate.promise;
      },
    });

    const controller = new AbortController();
    const checkPromise = Effect.runPromise(
      shouldBlockSidebarAgentChatEffect(ctx.deps, controller.signal),
    );

    controller.abort();
    refreshGate.resolve();
    const blocked = await checkPromise;

    expect(blocked).toBe(true);
    expect(ctx.showFullScreenOverlay).not.toHaveBeenCalled();
    expect(ctx.captureError).not.toHaveBeenCalled();
  });
});
