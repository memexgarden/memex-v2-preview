// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { ObsidianRuntime } from "../../../../touchpoints/obsidian/runtime";
import type {
  ObsidianSidebarBridgeConnection,
  ObsidianSidebarBridgeOptions,
} from "../types";
import {
  OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
  type MemexSidebarHostMessage,
} from "@/features/obsidian/utils/sidebar-iframe-bridge";
import { ObsidianSidebarSurfaceLogic } from "./obsidian-sidebar-surface-logic";

type RuntimeSnapshot = {
  colorTheme: "light" | "dark";
  hasAuthSession: boolean | null;
  user: { id: string } | null;
};

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function createHarness(options?: {
  ensureContext?: () => Promise<unknown>;
  getAuthSession?: () => Promise<AuthSessionPayload | null>;
  initialSnapshot?: Partial<RuntimeSnapshot>;
}) {
  const logger = new MemoryLoggerService();
  const postedMessages: MemexSidebarHostMessage[] = [];
  const stateListeners = new Set<() => void>();
  let snapshot: RuntimeSnapshot = {
    colorTheme: "dark",
    hasAuthSession: true,
    user: { id: "user-1" },
    ...options?.initialSnapshot,
  };
  let bridgeReady = false;
  let bridgeOptions: ObsidianSidebarBridgeOptions | null = null;
  const connection: ObsidianSidebarBridgeConnection = {
    attach: vi.fn(),
    detach: vi.fn(),
    handleIframeLoad: vi.fn(),
    ready: () => bridgeReady,
    postMessage: (message) => {
      postedMessages.push(message);
    },
  };

  const sessionPayload: AuthSessionPayload = {
    accessToken: ["access", "token"].join("-"),
    refreshToken: ["refresh", "token"].join("-"),
    expiresAt: 1_800_000_000,
    tokenType: "bearer",
    providerToken: null,
    providerRefreshToken: null,
  };

  const runtime = {
    logger,
    sidebarBaseUrl: "https://memex.example",
    sidebarBridge: {
      createConnection: (opts: ObsidianSidebarBridgeOptions) => {
        bridgeOptions = opts;
        return connection;
      },
    },
    ensureContext: options?.ensureContext ?? (async () => ({})),
    getStateSnapshot: () => snapshot,
    getAuthSession: options?.getAuthSession ?? (async () => sessionPayload),
    subscribeState: (listener: () => void) => {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
  } as unknown as ObsidianRuntime;

  const onHostBridgeReady = vi.fn();
  const onHostBridgeClosed = vi.fn();
  const startLoginFlow = vi.fn(async () => {});
  const openExternalUrl = vi.fn(async () => {});

  const logic = new ObsidianSidebarSurfaceLogic({
    runtime,
    initialInputs: {
      onHostBridgeReady,
      onHostBridgeClosed,
      startLoginFlow,
      openExternalUrl,
    },
  });
  onTestFinished(() => logic.cleanup());

  return {
    logic,
    logger,
    postedMessages,
    sessionPayload,
    onHostBridgeReady,
    onHostBridgeClosed,
    triggerReady: () => {
      bridgeReady = true;
      bridgeOptions?.onReady();
    },
    updateSnapshot: (patch: Partial<RuntimeSnapshot>) => {
      snapshot = { ...snapshot, ...patch };
      for (const listener of stateListeners) {
        listener();
      }
    },
  };
}

describe("ObsidianSidebarSurfaceLogic", () => {
  it("initializes the host bridge on ready and notifies onHostBridgeReady", async () => {
    const harness = createHarness();
    await harness.logic.initialize();

    harness.triggerReady();

    await vi.waitFor(() =>
      expect(harness.logic.state.initializeHostState).toBe("success"),
    );
    expect(harness.postedMessages).toEqual([
      {
        type: "memex:host:init",
        bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
        theme: "dark",
        baseUrl: "https://memex.example",
        hostEnvironment: "obsidian",
        featureFlags: {
          localMarkdownRendering: true,
          localEditorDropHandling: true,
          localInlineSearchRendering: false,
        },
      },
      {
        type: "memex:host:auth-session",
        bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
        session: harness.sessionPayload,
      },
    ]);
    expect(harness.onHostBridgeReady).toHaveBeenCalledOnce();
  });

  it("cancels host initialization when cleaned up before auth session resolves", async () => {
    const sessionRead = deferred<AuthSessionPayload | null>();
    const harness = createHarness({
      getAuthSession: () => sessionRead.promise,
    });
    await harness.logic.initialize();

    harness.triggerReady();
    await vi.waitFor(() => expect(harness.postedMessages).toHaveLength(1));

    await harness.logic.cleanup();
    sessionRead.resolve(harness.sessionPayload);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(harness.postedMessages).toHaveLength(1);
    expect(harness.onHostBridgeReady).not.toHaveBeenCalled();
    expect(harness.onHostBridgeClosed).toHaveBeenCalledOnce();
    expect(harness.logger.entries).toEqual([]);
  });

  it("logs a warning and records error state when host initialization fails", async () => {
    const harness = createHarness({
      getAuthSession: async () => {
        throw new Error("session unavailable");
      },
    });
    await harness.logic.initialize();

    harness.triggerReady();

    await vi.waitFor(() =>
      expect(harness.logic.state.initializeHostState).toBe("error"),
    );
    expect(harness.logic.state.initializeHostError).toBe("session unavailable");
    expect(harness.onHostBridgeReady).not.toHaveBeenCalled();
    expect(harness.logger.entries).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "[Memex Obsidian] Failed to initialize hosted dashboard state",
      }),
    );
  });

  it("syncs theme and auth session updates to a ready iframe bridge", async () => {
    const harness = createHarness();
    await harness.logic.initialize();

    harness.triggerReady();
    await vi.waitFor(() =>
      expect(harness.logic.state.initializeHostState).toBe("success"),
    );
    harness.postedMessages.length = 0;

    harness.updateSnapshot({
      colorTheme: "light",
      hasAuthSession: false,
      user: null,
    });

    await vi.waitFor(() =>
      expect(harness.logic.state.syncState).toBe("success"),
    );
    expect(harness.postedMessages).toEqual([
      {
        type: "memex:host:event",
        bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
        event: { type: "themeChanged", theme: "light" },
      },
      {
        type: "memex:host:auth-session",
        bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
        session: null,
      },
    ]);
  });
});
