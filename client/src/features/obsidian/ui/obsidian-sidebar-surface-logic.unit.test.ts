// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  authUser,
  createAuthBackground,
  session,
} from "@/features/auth/utils/test-auth-background";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { ObsidianSidebarBridgeService } from "@/features/obsidian/services/obsidian-sidebar-bridge-service";
import {
  OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
  type MemexSidebarHostMessage,
} from "@/features/obsidian/utils/sidebar-iframe-bridge";
import { ObsidianRuntime } from "../../../../touchpoints/obsidian/runtime";
import { ObsidianSidebarSurfaceLogic } from "./obsidian-sidebar-surface-logic";

const SIDEBAR_BASE_URL = "https://memex.example";

async function openSidebarSurface(options?: {
  createContext?: () => Promise<OptionsContextType>;
  onPostMessage?: (message: MemexSidebarHostMessage) => void;
  onHostBridgeReady?: (
    sendMessage: (message: MemexSidebarHostMessage) => void,
  ) => void;
}) {
  const user = buildTestUser();
  const auth = createAuthBackground({
    signedInAs: authUser(user.id),
    users: [user],
    isObsidian: true,
  });
  const globalHarness = await setupGlobalUILogicTest({
    initialUser: user,
    modules: {
      auth: auth.logic,
      onboarding: { events: new EventEmitter(), remoteInterface: {} },
      errorHandling: { events: new EventEmitter(), remoteInterface: {} },
    } as unknown as CoreBackgroundModules,
  });
  const context: OptionsContextType = {
    services: globalHarness.services,
    bgModules: globalHarness.bgModules,
    globalLogic: globalHarness.globalLogic,
    globalState: globalHarness.globalLogic.state,
    events: globalHarness.globalLogic.events,
    uiCapabilities: createAppUICapabilities(),
  };

  const logger = new MemoryLoggerService();
  const runtime = new ObsidianRuntime({
    sidebarBaseUrl: SIDEBAR_BASE_URL,
    sidebarBridge: new ObsidianSidebarBridgeService({ window }),
    externalUrls: {
      openWithAnchor: () => false,
      openInHost: async () => false,
    },
    pendingSignIn: { start: () => "sign-in-id", take: () => false },
    initialTheme: "dark",
    logger,
    createContext: options?.createContext ?? (async () => context),
  });
  onTestFinished(() => runtime.dispose());

  const postedMessages: MemexSidebarHostMessage[] = [];
  const iframeWindow = {
    postMessage: (message: MemexSidebarHostMessage) => {
      options?.onPostMessage?.(message);
      postedMessages.push(message);
    },
  } as unknown as Window;
  const iframe = document.createElement("iframe");
  Object.defineProperty(iframe, "contentWindow", { value: iframeWindow });

  const onHostBridgeReady = vi.fn(options?.onHostBridgeReady);
  const onHostBridgeClosed = vi.fn();
  const logic = new ObsidianSidebarSurfaceLogic({
    runtime,
    initialInputs: {
      onHostBridgeReady,
      onHostBridgeClosed,
      startLoginFlow: async () => {},
      openExternalUrl: async () => {},
    },
  });
  onTestFinished(() => logic.cleanup());

  await logic.initialize();
  logic.handleIframeRef(iframe);

  const sendIframeReady = () => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: SIDEBAR_BASE_URL,
        source: iframeWindow,
        data: {
          type: "memex:iframe:ready",
          bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
        },
      }),
    );
  };

  return {
    auth,
    globalLogic: globalHarness.globalLogic,
    runtime,
    logic,
    logger,
    postedMessages,
    onHostBridgeReady,
    onHostBridgeClosed,
    sendIframeReady,
  };
}

describe("ObsidianSidebarSurfaceLogic", () => {
  it("initializes the host bridge on ready and notifies onHostBridgeReady", async () => {
    const surface = await openSidebarSurface();

    surface.sendIframeReady();

    await vi.waitFor(() =>
      expect(surface.logic.state.initializeHostState).toBe("success"),
    );
    expect(surface.postedMessages).toEqual([
      {
        type: "memex:host:init",
        bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
        theme: "dark",
        baseUrl: SIDEBAR_BASE_URL,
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
        session: session(),
      },
    ]);
    expect(surface.onHostBridgeReady).toHaveBeenCalledOnce();
  });

  it("cancels host initialization when cleaned up before auth session resolves", async () => {
    const surface = await openSidebarSurface();
    const releaseRefresh = surface.auth.hold("auth.refreshIdToken");

    surface.sendIframeReady();
    await vi.waitFor(() => expect(surface.postedMessages).toHaveLength(1));

    await surface.logic.cleanup();
    releaseRefresh();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(surface.postedMessages).toHaveLength(1);
    expect(surface.onHostBridgeReady).not.toHaveBeenCalled();
    expect(surface.onHostBridgeClosed).toHaveBeenCalledOnce();
    expect(surface.logger.entries).toEqual([]);
  });

  it("logs a warning and records error state when context initialization fails", async () => {
    const surface = await openSidebarSurface({
      createContext: async () => {
        throw new Error("context unavailable");
      },
    });

    surface.sendIframeReady();

    await vi.waitFor(() =>
      expect(surface.logic.state.initializeHostState).toBe("error"),
    );
    expect(surface.logic.state.initializeHostError).toBe("context unavailable");
    expect(surface.onHostBridgeReady).not.toHaveBeenCalled();
    expect(surface.logger.entries).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "[Memex Obsidian] Failed to initialize hosted dashboard state",
      }),
    );
  });

  it("logs a warning when onHostBridgeReady throws synchronously", async () => {
    const surface = await openSidebarSurface({
      onHostBridgeReady: () => {
        throw new Error("host bridge callback failed");
      },
    });

    surface.sendIframeReady();

    await vi.waitFor(() =>
      expect(surface.logger.entries).toContainEqual(
        expect.objectContaining({
          level: "warn",
          message:
            "[Memex Obsidian] Failed to initialize hosted dashboard state",
        }),
      ),
    );
  });

  it("logs a warning and records error state when postMessage throws synchronously", async () => {
    const surface = await openSidebarSurface({
      onPostMessage: () => {
        throw new Error("iframe postMessage failed");
      },
    });

    surface.sendIframeReady();

    await vi.waitFor(() =>
      expect(surface.logic.state.initializeHostState).toBe("error"),
    );
    expect(surface.logic.state.initializeHostError).toBe(
      "iframe postMessage failed",
    );
    expect(surface.onHostBridgeReady).not.toHaveBeenCalled();
    expect(surface.logger.entries).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "[Memex Obsidian] Failed to initialize hosted dashboard state",
      }),
    );
  });

  it("syncs theme and auth session updates from the real runtime to the iframe bridge", async () => {
    const surface = await openSidebarSurface();

    surface.sendIframeReady();
    await vi.waitFor(() =>
      expect(surface.logic.state.initializeHostState).toBe("success"),
    );
    surface.postedMessages.length = 0;

    surface.runtime.setHostColorTheme("light");
    surface.globalLogic.clearWebsiteAuthentication();

    await vi.waitFor(() =>
      expect(surface.postedMessages).toContainEqual({
        type: "memex:host:auth-session",
        bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
        session: null,
      }),
    );
    expect(surface.postedMessages).toContainEqual({
      type: "memex:host:event",
      bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
      event: { type: "themeChanged", theme: "light" },
    });
    expect(surface.logic.state.syncState).toBe("success");
  });
});
