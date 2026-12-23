// @vitest-environment happy-dom
import { Notice } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { ObsidianSidebarBridgeService } from "@/features/obsidian/services/obsidian-sidebar-bridge-service";
import {
  OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
  type MemexSidebarHostMessage,
} from "@/features/obsidian/utils/sidebar-iframe-bridge";
import { ObsidianRuntime } from "../../../../touchpoints/obsidian/runtime";
import { ObsidianSidebarSurfaceLogic } from "./obsidian-sidebar-surface-logic";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function createAuthSession(accessToken: string): AuthSessionPayload {
  return {
    accessToken,
    refreshToken: `refresh-${accessToken}`,
    expiresAt: 1_900_000_000,
    tokenType: "bearer",
    providerToken: null,
    providerRefreshToken: null,
  };
}

function createFakeRuntime(options?: {
  refreshIdToken?: () => Promise<AuthSessionPayload | null>;
}) {
  const listeners = new Set<() => void>();
  const globalState: {
    colorTheme: "light" | "dark";
    hasAuthSession: boolean | null;
    user: { id: string } | null;
  } = {
    colorTheme: "dark",
    hasAuthSession: true,
    user: { id: "user-1" },
  };
  let initializedCount = 0;
  let cleanedUpCount = 0;
  let disposedCount = 0;

  const globalLogic = {
    get state() {
      return globalState;
    },
    initialize: async () => {
      initializedCount += 1;
    },
    cleanup: async () => {
      cleanedUpCount += 1;
    },
    applyHostColorTheme: (theme: "light" | "dark") => {
      globalState.colorTheme = theme;
      for (const listener of listeners) {
        listener();
      }
    },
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
        refreshIdToken:
          options?.refreshIdToken ??
          (async () => createAuthSession("token-initial")),
        completeOAuthFromCallbackUrl: async () => undefined,
        confirmAuth: async () => undefined,
      },
    },
    services: {},
    events: {},
    uiCapabilities: {},
  };

  const runtime = new ObsidianRuntime({
    externalUrls: {
      openWithAnchor: () => true,
      openInHost: async () => true,
    },
    pendingSignIn: {
      start: () => "sign-in-id",
      take: () => true,
    },
    sidebarBaseUrl: "https://memex.garden",
    sidebarBridge: new ObsidianSidebarBridgeService({ window }),
    initialTheme: "dark",
    setupContext: vi.fn().mockResolvedValue(context),
    disposeContext: () => {
      disposedCount += 1;
    },
  });

  const setGlobalState = (
    patch: Partial<{
      colorTheme: "light" | "dark";
      hasAuthSession: boolean | null;
      user: { id: string } | null;
    }>,
  ) => {
    Object.assign(globalState, patch);
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    runtime,
    setGlobalState,
    counts: () => ({
      initializedCount,
      cleanedUpCount,
      disposedCount,
      globalListenerCount: listeners.size,
    }),
  };
}

async function openWithFailedRead(hasAuthSession: boolean | null) {
  return openPage({ hasAuthSession, firstToken: null });
}

/** Opens a page. Session reads fail until `recover`, except for a first token. */
async function openPage({
  hasAuthSession = true,
  user = { id: "user-1" },
  firstToken,
}: {
  hasAuthSession?: boolean | null;
  user?: { id: string } | null;
  firstToken: string | null;
}) {
  const failRead = async (): Promise<AuthSessionPayload> => {
    throw new Error("Auth session lookup timed out");
  };
  let refreshIdToken =
    firstToken == null
      ? failRead
      : async () => {
          refreshIdToken = failRead;
          return createAuthSession(firstToken);
        };
  const { runtime, setGlobalState } = createFakeRuntime({
    refreshIdToken: () => refreshIdToken(),
  });
  setGlobalState({ hasAuthSession, user });
  const report = vi
    .spyOn(runtime, "reportSidebarError")
    .mockImplementation((_error, context) => new Notice(context));
  const logic = new ObsidianSidebarSurfaceLogic({
    runtime,
    initialInputs: { startLoginFlow: vi.fn(), openExternalUrl: vi.fn() },
  });
  await logic.initialize();
  const { posted, dispatchReady } = attachIframe(logic);
  dispatchReady();
  return {
    logic,
    posted,
    dispatchReady,
    report,
    setGlobalState,
    recover: () => {
      refreshIdToken = async () => createAuthSession("recovered");
    },
    stop: async () => {
      await logic.cleanup();
      await runtime.dispose();
    },
  };
}

function sessions(posted: Array<{ message: MemexSidebarHostMessage }>) {
  return posted.flatMap(({ message }) =>
    message.type === "memex:host:auth-session"
      ? [message.session?.accessToken ?? null]
      : [],
  );
}

function attachIframe(logic: ObsidianSidebarSurfaceLogic) {
  const posted: Array<{
    message: MemexSidebarHostMessage;
    targetOrigin: string;
  }> = [];
  const fakeWindow = {
    postMessage: (message: MemexSidebarHostMessage, targetOrigin: string) => {
      posted.push({ message, targetOrigin });
    },
  };
  const iframe = document.createElement("iframe");
  Object.defineProperty(iframe, "contentWindow", {
    value: fakeWindow,
    configurable: true,
  });
  logic.handleIframeRef(iframe);
  return {
    iframe,
    posted,
    dispatchReady: () => {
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

describe("ObsidianSidebarSurfaceLogic", () => {
  it("isolates per-pane state and keeps sibling panes active when one pane cleans up", async () => {
    let activeToken = "token-user-1";
    const { runtime, setGlobalState, counts } = createFakeRuntime({
      refreshIdToken: async () => createAuthSession(activeToken),
    });

    const onReadyA = vi.fn();
    const onClosedA = vi.fn();
    const onReadyB = vi.fn();
    const onClosedB = vi.fn();

    const paneA = new ObsidianSidebarSurfaceLogic({
      runtime,
      initialInputs: {
        startLoginFlow: async () => undefined,
        openExternalUrl: async () => undefined,
        onHostBridgeReady: onReadyA,
        onHostBridgeClosed: onClosedA,
      },
    });
    const paneB = new ObsidianSidebarSurfaceLogic({
      runtime,
      initialInputs: {
        startLoginFlow: async () => undefined,
        openExternalUrl: async () => undefined,
        onHostBridgeReady: onReadyB,
        onHostBridgeClosed: onClosedB,
      },
    });

    await paneA.initialize();
    await paneB.initialize();

    const iframeA = attachIframe(paneA);
    const iframeB = attachIframe(paneB);

    iframeA.dispatchReady();
    iframeB.dispatchReady();
    await vi.waitFor(() => {
      expect(onReadyA).toHaveBeenCalledTimes(1);
      expect(onReadyB).toHaveBeenCalledTimes(1);
    });

    expect(paneA.state.initializeHostState).toBe("success");
    expect(paneB.state.initializeHostState).toBe("success");
    expect(iframeA.posted.map((entry) => entry.message.type)).toEqual([
      "memex:host:init",
      "memex:host:auth-session",
    ]);
    expect(iframeB.posted.map((entry) => entry.message.type)).toEqual([
      "memex:host:init",
      "memex:host:auth-session",
    ]);

    // Closing Pane A releases only Pane A's listeners and leaves runtime and Pane B intact.
    await paneA.cleanup();
    expect(onClosedA).toHaveBeenCalledTimes(1);
    expect(onClosedB).toHaveBeenCalledTimes(0);
    expect(counts().disposedCount).toBe(0);
    expect(counts().cleanedUpCount).toBe(0);

    const paneAMessageCountBeforeUpdate = iframeA.posted.length;
    activeToken = "token-user-2";
    setGlobalState({
      colorTheme: "light",
      hasAuthSession: true,
      user: { id: "user-2" },
    });

    await vi.waitFor(() => {
      expect(iframeB.posted).toContainEqual({
        message: {
          type: "memex:host:auth-session",
          bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
          session: createAuthSession("token-user-2"),
        },
        targetOrigin: "https://memex.garden",
      });
    });

    expect(iframeB.posted).toContainEqual({
      message: {
        type: "memex:host:event",
        bridgeVersion: OBSIDIAN_SIDEBAR_BRIDGE_VERSION,
        event: { type: "themeChanged", theme: "light" },
      },
      targetOrigin: "https://memex.garden",
    });
    expect(iframeA.posted.length).toBe(paneAMessageCountBeforeUpdate);

    await paneB.cleanup();
    await runtime.dispose();
  });

  it("suppresses stale initialStateRequest and runtimeStateRequest refreshes", async () => {
    const tokenGates = [
      createDeferred<AuthSessionPayload | null>(),
      createDeferred<AuthSessionPayload | null>(),
      createDeferred<AuthSessionPayload | null>(),
      createDeferred<AuthSessionPayload | null>(),
    ];
    let callIndex = 0;
    const { runtime, setGlobalState } = createFakeRuntime({
      refreshIdToken: () => {
        const next = tokenGates[callIndex];
        callIndex += 1;
        return next.promise;
      },
    });

    const onReady = vi.fn();
    const logic = new ObsidianSidebarSurfaceLogic({
      runtime,
      initialInputs: {
        startLoginFlow: async () => undefined,
        openExternalUrl: async () => undefined,
        onHostBridgeReady: onReady,
      },
    });
    await logic.initialize();
    const { posted, dispatchReady } = attachIframe(logic);

    // First ready starts initialStateRequest #1, then second ready supersedes it.
    dispatchReady();
    await vi.waitFor(() => {
      expect(callIndex).toBe(1);
    });
    dispatchReady();
    await vi.waitFor(() => {
      expect(callIndex).toBe(2);
    });

    // Resolve stale #1 first: it must be ignored and must not trigger onHostBridgeReady.
    tokenGates[0].resolve(createAuthSession("stale-init-token"));
    await Promise.resolve();
    await Promise.resolve();
    expect(onReady).toHaveBeenCalledTimes(0);
    expect(
      posted.filter(
        (entry) => entry.message.type === "memex:host:auth-session",
      ),
    ).toEqual([]);

    // Resolve current #2: it posts the current session and signals ready once.
    tokenGates[1].resolve(createAuthSession("fresh-init-token"));
    await vi.waitFor(() => {
      expect(onReady).toHaveBeenCalledTimes(1);
    });
    expect(
      posted
        .filter((entry) => entry.message.type === "memex:host:auth-session")
        .map((entry) =>
          entry.message.type === "memex:host:auth-session"
            ? entry.message.session?.accessToken
            : null,
        ),
    ).toEqual(["fresh-init-token"]);

    // Now fire two runtime auth refreshes in quick succession; only the newest wins.
    setGlobalState({ user: { id: "user-stale" }, hasAuthSession: true });
    await vi.waitFor(() => {
      expect(callIndex).toBe(3);
    });
    setGlobalState({ user: { id: "user-fresh" }, hasAuthSession: true });
    await vi.waitFor(() => {
      expect(callIndex).toBe(4);
    });

    tokenGates[2].resolve(createAuthSession("stale-sync-token"));
    await Promise.resolve();
    await Promise.resolve();
    tokenGates[3].resolve(createAuthSession("fresh-sync-token"));

    await vi.waitFor(() => {
      expect(logic.state.syncState).toBe("success");
    });

    expect(
      posted
        .filter((entry) => entry.message.type === "memex:host:auth-session")
        .map((entry) =>
          entry.message.type === "memex:host:auth-session"
            ? entry.message.session?.accessToken
            : null,
        ),
    ).toEqual(["fresh-init-token", "fresh-sync-token"]);

    await logic.cleanup();
    await runtime.dispose();
  });

  it("sends an empty session to the page of a signed-out person without a report", async () => {
    const { posted, report, stop } = await openWithFailedRead(false);
    await vi.waitFor(() => expect(sessions(posted)).toEqual([null]));
    expect(report).not.toHaveBeenCalled();
    await stop();
  });

  it("does not sign the page out when the read fails, reports once and sends the session after the next change", async () => {
    const { logic, posted, report, setGlobalState, recover, stop } =
      await openWithFailedRead(true);
    await vi.waitFor(() =>
      expect(logic.state.initializeHostState).toBe("success"),
    );
    setGlobalState({ colorTheme: "light" });
    await vi.waitFor(() => expect(logic.state.syncState).toBe("success"));
    expect(sessions(posted)).toEqual([]);
    expect(report).toHaveBeenCalledTimes(1);

    recover();
    setGlobalState({ colorTheme: "dark" });
    await vi.waitFor(() => expect(sessions(posted)).toEqual(["recovered"]));
    await stop();
  });

  it.each([
    { name: "another account", user: { id: "user-1" } },
    { name: "an account without a profile", user: null },
  ])(
    "signs an open page of $name out when the read for a new account fails, then sends the new session",
    async ({ user }) => {
      const { posted, setGlobalState, recover, stop } = await openPage({
        user,
        firstToken: "token-a",
      });
      await vi.waitFor(() => expect(sessions(posted)).toEqual(["token-a"]));
      setGlobalState({ user: { id: "user-2" } });
      await vi.waitFor(() =>
        expect(sessions(posted)).toEqual(["token-a", null]),
      );
      recover();
      setGlobalState({ colorTheme: "light" });
      await vi.waitFor(() =>
        expect(sessions(posted)).toEqual(["token-a", null, "recovered"]),
      );
      await stop();
    },
  );

  it("keeps the session of a reloaded page only for the same account when the read fails", async () => {
    const { logic, posted, dispatchReady, report, setGlobalState, stop } =
      await openPage({ firstToken: "token-a" });
    await vi.waitFor(() => expect(sessions(posted)).toEqual(["token-a"]));
    dispatchReady();
    await vi.waitFor(() => expect(report).toHaveBeenCalledOnce());
    await vi.waitFor(() =>
      expect(logic.state.initializeHostState).toBe("success"),
    );
    expect(sessions(posted)).toEqual(["token-a"]);

    // The page reloads before the change reaches it, so the first load reads.
    logic.handleIframeLoad();
    logic.handleIframeLoad();
    setGlobalState({ user: { id: "user-2" } });
    dispatchReady();
    await vi.waitFor(() => expect(sessions(posted)).toEqual(["token-a", null]));
    await stop();
  });

  it("waits for a known account state after a failed read, then signs a signed-out page out", async () => {
    const { logic, posted, setGlobalState, stop } =
      await openWithFailedRead(null);
    await vi.waitFor(() =>
      expect(logic.state.initializeHostState).toBe("success"),
    );
    expect(sessions(posted)).toEqual([]);
    setGlobalState({ hasAuthSession: false });
    await vi.waitFor(() => expect(sessions(posted)).toEqual([null]));
    await stop();
  });

  it("keeps the pending session and later theme changes when the iframe is ready before its load event", async () => {
    const gate = createDeferred<AuthSessionPayload | null>();
    const refreshIdToken = vi.fn(() => gate.promise);
    const { runtime, setGlobalState } = createFakeRuntime({ refreshIdToken });
    const logic = new ObsidianSidebarSurfaceLogic({
      runtime,
      initialInputs: { startLoginFlow: vi.fn(), openExternalUrl: vi.fn() },
    });
    await logic.initialize();
    const { posted, dispatchReady } = attachIframe(logic);
    dispatchReady();
    await vi.waitFor(() => expect(refreshIdToken).toHaveBeenCalledOnce());
    logic.handleIframeLoad();
    gate.resolve(createAuthSession("token-initial"));
    await vi.waitFor(() =>
      expect(logic.state.initializeHostState).toBe("success"),
    );
    setGlobalState({ colorTheme: "light" });
    await vi.waitFor(() =>
      expect(posted.map(({ message }) => message.type)).toEqual([
        "memex:host:init",
        "memex:host:auth-session",
        "memex:host:event",
      ]),
    );
    await logic.cleanup();
    await runtime.dispose();
  });

  it("drops a pending session when the iframe reloads", async () => {
    const gate = createDeferred<AuthSessionPayload | null>();
    const refreshIdToken = vi.fn(() => gate.promise);
    const { runtime } = createFakeRuntime({ refreshIdToken });
    const logic = new ObsidianSidebarSurfaceLogic({
      runtime,
      initialInputs: { startLoginFlow: vi.fn(), openExternalUrl: vi.fn() },
    });
    await logic.initialize();
    const { posted, dispatchReady } = attachIframe(logic);
    logic.handleIframeLoad();
    dispatchReady();
    await vi.waitFor(() => expect(refreshIdToken).toHaveBeenCalledOnce());
    logic.handleIframeLoad();
    gate.resolve(null);
    await logic.cleanup();
    await runtime.dispose();
    expect(posted.map(({ message }) => message.type)).toEqual([
      "memex:host:init",
    ]);
  });

  it("releases window message listeners on cleanup and resets interrupted running state on restart", async () => {
    const authGate = createDeferred<AuthSessionPayload | null>();
    const addListenerSpy = vi.spyOn(window, "addEventListener");
    const removeListenerSpy = vi.spyOn(window, "removeEventListener");

    const { runtime } = createFakeRuntime({
      refreshIdToken: () => authGate.promise,
    });

    const logic = new ObsidianSidebarSurfaceLogic({
      runtime,
      initialInputs: {
        startLoginFlow: async () => undefined,
        openExternalUrl: async () => undefined,
      },
    });
    await logic.initialize();
    const { posted, dispatchReady } = attachIframe(logic);
    dispatchReady();
    await vi.waitFor(() => {
      expect(logic.state.initializeHostState).toBe("running");
    });

    await logic.cleanup();
    const addedMessageListeners = addListenerSpy.mock.calls.filter(
      ([eventName]) => eventName === "message",
    ).length;
    const removedMessageListeners = removeListenerSpy.mock.calls.filter(
      ([eventName]) => eventName === "message",
    ).length;
    expect(addedMessageListeners).toBeGreaterThan(0);
    expect(removedMessageListeners).toBe(addedMessageListeners);

    // Late resolution after cleanup posts nothing.
    const messageCountAfterCleanup = posted.length;
    authGate.resolve(createAuthSession("late-after-cleanup"));
    await Promise.resolve();
    expect(posted.length).toBe(messageCountAfterCleanup);

    // Restarting the Logic resets interrupted running state back to pristine.
    await logic.initialize();
    expect(logic.state.initializeHostState).toBe("pristine");

    await logic.cleanup();
    await runtime.dispose();
    addListenerSpy.mockRestore();
    removeListenerSpy.mockRestore();
  });
});
