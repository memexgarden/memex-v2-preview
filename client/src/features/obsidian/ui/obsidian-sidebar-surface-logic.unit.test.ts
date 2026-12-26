import { describe, expect, it, vi } from "vitest";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { ObsidianSidebarSurfaceLogic } from "./obsidian-sidebar-surface-logic";
import {
  connectPage,
  createDeferred,
  createTestRuntime,
  setupObsidianTestApp,
  withToken,
} from "../../../../touchpoints/obsidian/test-obsidian-app";

const readError = new Error("Session lookup timed out");

async function setupSurface(
  options?: Parameters<typeof setupObsidianTestApp>[0],
) {
  const app = await setupObsidianTestApp(options);
  const { runtime, disposeContext } = createTestRuntime(
    async () => app.context,
  );
  const report = vi.spyOn(runtime, "reportSidebarError");
  const readSession = app.readSession.getMockImplementation()!;
  return {
    ...app,
    runtime,
    disposeContext,
    report,
    failReads: () => app.readSession.mockRejectedValue(readError),
    restoreReads: () => app.readSession.mockImplementation(readSession),
    /** Starts a pane with a page that did not send its ready message. */
    openPane: async () => {
      const onReady = vi.fn();
      const onClosed = vi.fn();
      const logic = new ObsidianSidebarSurfaceLogic({
        runtime,
        initialInputs: {
          startLoginFlow: async () => undefined,
          openExternalUrl: async () => undefined,
          onHostBridgeReady: onReady,
          onHostBridgeClosed: onClosed,
        },
      });
      await logic.initialize();
      const iframe = document.createElement("iframe");
      const page = connectPage(iframe);
      logic.handleIframeRef(iframe);
      return { logic, onReady, onClosed, ...page };
    },
  };
}

function types(pane: { posted: Array<{ type: string }> }) {
  return pane.posted.map(({ type }) => type);
}

describe("ObsidianSidebarSurfaceLogic", () => {
  it("isolates per-pane state and keeps sibling panes active when one pane cleans up", async () => {
    const app = await setupSurface();
    const cleanup = vi.spyOn(app.globalLogic, "cleanup");
    const paneA = await app.openPane();
    const paneB = await app.openPane();
    paneA.sendReady();
    paneB.sendReady();
    await vi.waitFor(() => {
      expect(paneA.onReady).toHaveBeenCalledOnce();
      expect(paneB.onReady).toHaveBeenCalledOnce();
    });
    for (const pane of [paneA, paneB]) {
      expect(pane.logic.state.initializeHostState).toBe("success");
      expect(types(pane)).toEqual([
        "memex:host:init",
        "memex:host:auth-session",
      ]);
    }

    // Closing Pane A releases only its listeners. Pane B and the runtime stay.
    await paneA.logic.cleanup();
    expect(paneA.onClosed).toHaveBeenCalledOnce();
    expect(paneB.onClosed).not.toHaveBeenCalled();
    expect(app.disposeContext).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();

    app.globalLogic.applyHostColorTheme("light");
    await app.switchAccount();
    await vi.waitFor(() =>
      expect(paneB.tokens()).toEqual([
        app.first.access_token,
        app.second.access_token,
      ]),
    );
    expect(paneB.posted).toContainEqual(
      expect.objectContaining({
        event: { type: "themeChanged", theme: "light" },
      }),
    );
    expect(paneA.posted).toHaveLength(2);
    await paneB.logic.cleanup();
  });

  it("suppresses stale initial and runtime session reads", async () => {
    const app = await setupSurface();
    const session = (await app.readSession())!;
    const gates = Array.from({ length: 4 }, () =>
      createDeferred<AuthSessionPayload>(),
    );
    app.readSession.mockClear();
    for (const gate of gates) app.readSession.mockReturnValueOnce(gate.promise);
    const pane = await app.openPane();
    const reads = (count: number) =>
      vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(count));

    // The second ready message replaces the first read.
    pane.sendReady();
    await reads(1);
    pane.sendReady();
    await reads(2);
    gates[0].resolve(withToken(session, "stale-init"));
    gates[1].resolve(withToken(session, "fresh-init"));
    await vi.waitFor(() => expect(pane.onReady).toHaveBeenCalledOnce());
    expect(pane.tokens()).toEqual(["fresh-init"]);

    // The second account change replaces the first read.
    await app.switchAccount();
    await reads(3);
    app.globalLogic.setCurrentUser(null);
    await reads(4);
    gates[2].resolve(withToken(session, "stale-sync"));
    gates[3].resolve(withToken(session, "fresh-sync"));
    await vi.waitFor(() => expect(pane.logic.state.syncState).toBe("success"));
    expect(pane.tokens()).toEqual(["fresh-init", "fresh-sync"]);
    await pane.logic.cleanup();
  });

  it("sends an empty session to the page of a signed-out person without a report", async () => {
    const app = await setupSurface();
    app.globalLogic.clearWebsiteAuthentication();
    app.failReads();
    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() => expect(pane.tokens()).toEqual([null]));
    expect(app.report).not.toHaveBeenCalled();
    await pane.logic.cleanup();
  });

  it("does not sign the page out when the read fails, reports once and sends the session after the next change", async () => {
    const app = await setupSurface();
    app.failReads();
    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() =>
      expect(pane.logic.state.initializeHostState).toBe("success"),
    );
    app.globalLogic.applyHostColorTheme("light");
    await vi.waitFor(() => expect(pane.logic.state.syncState).toBe("success"));
    expect(pane.tokens()).toEqual([]);
    expect(app.report).toHaveBeenCalledOnce();

    app.restoreReads();
    app.globalLogic.applyHostColorTheme("dark");
    await vi.waitFor(() =>
      expect(pane.tokens()).toEqual([app.first.access_token]),
    );
    await pane.logic.cleanup();
  });

  it.each([
    { name: "another account", hasProfile: true },
    { name: "an account without a profile", hasProfile: false },
  ])(
    "signs an open page of $name out when the read for a new account fails, then sends the new session",
    async ({ hasProfile }) => {
      const app = await setupSurface();
      if (!hasProfile) app.globalLogic.setCurrentUser(null);
      const [first, second] = [app.first.access_token, app.second.access_token];
      const pane = await app.openPane();
      pane.sendReady();
      await vi.waitFor(() => expect(pane.tokens()).toEqual([first]));
      app.failReads();
      await app.switchAccount();
      await vi.waitFor(() => expect(pane.tokens()).toEqual([first, null]));
      app.restoreReads();
      app.globalLogic.applyHostColorTheme("light");
      await vi.waitFor(() =>
        expect(pane.tokens()).toEqual([first, null, second]),
      );
      await pane.logic.cleanup();
    },
  );

  it("keeps the session of a reloaded page only for the same account when the read fails", async () => {
    const app = await setupSurface();
    const first = app.first.access_token;
    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() => expect(pane.onReady).toHaveBeenCalledOnce());
    app.failReads();
    pane.sendReady();
    await vi.waitFor(() => expect(pane.onReady).toHaveBeenCalledTimes(2));
    expect(app.report).toHaveBeenCalledOnce();
    expect(pane.tokens()).toEqual([first]);

    // The page reloads before the change reaches it, so the first load reads.
    pane.logic.handleIframeLoad();
    pane.logic.handleIframeLoad();
    await app.switchAccount();
    expect(pane.tokens()).toEqual([first]);
    pane.sendReady();
    await vi.waitFor(() => expect(pane.tokens()).toEqual([first, null]));
    await pane.logic.cleanup();
  });

  it("waits for a known account state after a failed read, then signs a signed-out page out", async () => {
    const app = await setupSurface({ signedOut: true });
    app.failReads();
    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() =>
      expect(pane.logic.state.initializeHostState).toBe("success"),
    );
    expect(pane.tokens()).toEqual([]);
    app.globalLogic.clearWebsiteAuthentication();
    await vi.waitFor(() => expect(pane.tokens()).toEqual([null]));
    await pane.logic.cleanup();
  });

  it("keeps the pending session and later theme changes when the iframe is ready before its load event", async () => {
    const app = await setupSurface();
    const gate = createDeferred<AuthSessionPayload>();
    const session = (await app.readSession())!;
    app.readSession.mockClear();
    app.readSession.mockReturnValueOnce(gate.promise);
    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledOnce());
    pane.logic.handleIframeLoad();
    gate.resolve(session);
    await vi.waitFor(() =>
      expect(pane.logic.state.initializeHostState).toBe("success"),
    );
    app.globalLogic.applyHostColorTheme("light");
    await vi.waitFor(() =>
      expect(types(pane)).toEqual([
        "memex:host:init",
        "memex:host:auth-session",
        "memex:host:event",
      ]),
    );
    await pane.logic.cleanup();
  });

  it("drops a pending session when the iframe reloads", async () => {
    const app = await setupSurface();
    const session = (await app.readSession())!;
    const gate = createDeferred<AuthSessionPayload>();
    app.readSession.mockClear();
    app.readSession.mockReturnValueOnce(gate.promise);
    const pane = await app.openPane();
    pane.logic.handleIframeLoad();
    pane.sendReady();
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledOnce());
    pane.logic.handleIframeLoad();
    gate.resolve(session);
    await pane.logic.cleanup();
    await app.runtime.dispose();
    expect(types(pane)).toEqual(["memex:host:init"]);
  });

  it("releases window message listeners on cleanup and resets interrupted running state on restart", async () => {
    const app = await setupSurface();
    const session = (await app.readSession())!;
    const gate = createDeferred<AuthSessionPayload>();
    app.readSession.mockReturnValue(gate.promise);
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const messageCalls = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls.filter(([name]) => name === "message").length;
    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() =>
      expect(pane.logic.state.initializeHostState).toBe("running"),
    );
    await pane.logic.cleanup();
    expect(messageCalls(add)).toBeGreaterThan(0);
    expect(messageCalls(remove)).toBe(messageCalls(add));

    // A late session after cleanup posts nothing.
    const { length } = pane.posted;
    gate.resolve(session);
    await Promise.resolve();
    expect(pane.posted).toHaveLength(length);

    await pane.logic.initialize();
    expect(pane.logic.state.initializeHostState).toBe("pristine");
    await pane.logic.cleanup();
  });

  it("supersedes a pending initial session read on runtime sync without blocking bridge readiness", async () => {
    const app = await setupSurface();
    const session = (await app.readSession())!;
    const initGate = createDeferred<AuthSessionPayload>();
    const syncGate = createDeferred<AuthSessionPayload>();
    app.readSession.mockClear();
    app.readSession
      .mockReturnValueOnce(initGate.promise)
      .mockReturnValueOnce(syncGate.promise);

    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(1));

    // A theme update during initial auth lookup starts a newer runtime sync read.
    app.globalLogic.applyHostColorTheme("light");
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(2));

    // Handshake completes even before the superseded initial read settles.
    await vi.waitFor(() => expect(pane.onReady).toHaveBeenCalledOnce());
    const [sendHostMessage] = pane.onReady.mock.calls[0];
    sendHostMessage({
      type: "memex:host:event",
      bridgeVersion: 1,
      event: {
        type: "openSearchNotes",
        contentEntityId: "page-1",
        title: "Saved note",
      },
    });

    syncGate.resolve(withToken(session, "fresh-sync"));
    await vi.waitFor(() => expect(pane.logic.state.syncState).toBe("success"));
    expect(pane.tokens()).toEqual(["fresh-sync"]);

    initGate.resolve(withToken(session, "stale-init"));
    await Promise.resolve();
    expect(pane.tokens()).toEqual(["fresh-sync"]);
    expect(pane.posted).toContainEqual(
      expect.objectContaining({
        event: {
          type: "openSearchNotes",
          contentEntityId: "page-1",
          title: "Saved note",
        },
      }),
    );
    await pane.logic.cleanup();
  });

  it("drops a stale initial session read after switching accounts away and back", async () => {
    const app = await setupSurface();
    const session = (await app.readSession())!;
    const initialAGate = createDeferred<AuthSessionPayload>();
    const accountBGate = createDeferred<AuthSessionPayload>();
    const returnedAGate = createDeferred<AuthSessionPayload>();
    app.readSession.mockClear();
    app.readSession
      .mockReturnValueOnce(initialAGate.promise)
      .mockReturnValueOnce(accountBGate.promise)
      .mockReturnValueOnce(returnedAGate.promise);

    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(1));

    await app.switchAccount();
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(2));
    accountBGate.resolve(withToken(session, "account-b"));
    await vi.waitFor(() => expect(pane.tokens()).toEqual(["account-b"]));

    await app.switchTo(app.first);
    app.globalLogic.acceptAuthenticatedUser(app.firstUser);
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(3));
    returnedAGate.resolve(withToken(session, "fresh-account-a"));
    await vi.waitFor(() =>
      expect(pane.tokens()).toEqual(["account-b", "fresh-account-a"]),
    );

    initialAGate.resolve(withToken(session, "stale-account-a"));
    await vi.waitFor(() => expect(pane.onReady).toHaveBeenCalledOnce());
    expect(pane.tokens()).toEqual(["account-b", "fresh-account-a"]);
    await pane.logic.cleanup();
  });

  it("preserves bridge readiness when a superseding runtime sync fails and recovers on the next change", async () => {
    const app = await setupSurface();
    const initGate = createDeferred<AuthSessionPayload>();
    const failedSyncGate = createDeferred<AuthSessionPayload>();
    app.readSession.mockClear();
    app.readSession
      .mockReturnValueOnce(initGate.promise)
      .mockReturnValueOnce(failedSyncGate.promise);

    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(1));

    app.globalLogic.applyHostColorTheme("light");
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(pane.onReady).toHaveBeenCalledOnce());

    failedSyncGate.reject(readError);
    await vi.waitFor(() => expect(pane.logic.state.syncState).toBe("success"));
    expect(app.report).toHaveBeenCalledOnce();
    expect(pane.tokens()).toEqual([]);

    // Late rejection from the superseded initial read does not report again.
    initGate.reject(readError);
    await Promise.resolve();
    expect(app.report).toHaveBeenCalledOnce();

    app.restoreReads();
    app.globalLogic.applyHostColorTheme("dark");
    await vi.waitFor(() =>
      expect(pane.tokens()).toEqual([app.first.access_token]),
    );
    await pane.logic.cleanup();
  });

  it("suppresses a pending initial session read across teardown, account change, and reconnect", async () => {
    const app = await setupSurface();
    const session = (await app.readSession())!;
    const beforeTeardownGate = createDeferred<AuthSessionPayload>();
    const afterReopenGate = createDeferred<AuthSessionPayload>();
    app.readSession.mockClear();
    app.readSession
      .mockReturnValueOnce(beforeTeardownGate.promise)
      .mockReturnValueOnce(afterReopenGate.promise);

    const pane = await app.openPane();
    pane.sendReady();
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(1));

    await pane.logic.cleanup();
    expect(pane.onClosed).toHaveBeenCalledOnce();

    await app.switchAccount();
    await pane.logic.initialize();
    pane.sendReady();
    await vi.waitFor(() => expect(app.readSession).toHaveBeenCalledTimes(2));

    beforeTeardownGate.resolve(withToken(session, "stale-before-teardown"));
    afterReopenGate.resolve(withToken(session, "fresh-after-reopen"));
    await vi.waitFor(() => expect(pane.onReady).toHaveBeenCalledOnce());

    expect(pane.tokens()).toEqual(["fresh-after-reopen"]);
    await pane.logic.cleanup();
  });
});
