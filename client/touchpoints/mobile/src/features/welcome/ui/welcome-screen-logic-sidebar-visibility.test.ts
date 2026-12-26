import { MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE } from "@app/common/features/mobile-browser/types";
import {
  assertNoUnexpectedConsoleCalls,
  installExpectedConsoleCallTracker,
  installGlobalConsoleSuppression,
  resetExpectedConsoleTestState,
  type ExpectedConsoleCallTracker,
} from "@app/common/features/core/utils/expected-console";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

type WelcomeTest = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;

const ORIGIN = "http://127.0.0.1:3000";
const MAIN_URL = `${ORIGIN}/dashboard`;

const started: WelcomeTest[] = [];
let consoleTracker: ExpectedConsoleCallTracker;

const start = async (
  options?: Parameters<typeof setupWelcomeScreenTest>[0],
) => {
  const t = await setupWelcomeScreenTest(options);
  started.push(t);
  return t;
};

const SIDEBAR_KEY = "memex-mobile-action-sidebar-visible-v1";

const choose = (t: WelcomeTest, isVisible: boolean) =>
  t.sendFromDashboard({
    type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
    isVisible,
    reason: "user-preference",
  });

/** Holds the next save in the storage of the phone. A rejected release fails it. */
function holdNextSave(t: WelcomeTest) {
  const { asyncStorage } = t.app.storage;
  const reached = Promise.withResolvers<string>();
  const release = Promise.withResolvers<void>();
  const setItem = asyncStorage.setItem.bind(asyncStorage);
  const write = vi
    .spyOn(asyncStorage, "setItem")
    .mockImplementation(async (key, value) => {
      if (key !== SIDEBAR_KEY) return setItem(key, value);
      write.mockRestore();
      reached.resolve(value);
      await release.promise;
      return setItem(key, value);
    });
  return { reached: reached.promise, release };
}

const sidebarMessage = (isVisible: boolean, reason?: "user-preference") =>
  webViewMessage(MAIN_URL, {
    type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
    isVisible,
    reason,
  });

beforeEach(() => {
  installGlobalConsoleSuppression();
  resetExpectedConsoleTestState();
  consoleTracker = installExpectedConsoleCallTracker([
    {
      id: "launch-diagnostic",
      method: "warn",
      messageStartsWith: "[mobile-launch-diagnostic]",
      minCalls: 0,
    },
    {
      id: "share-startup",
      method: "log",
      messageStartsWith: "[mobile-share-startup]",
      minCalls: 0,
    },
  ]);
});

afterEach(async () => {
  for (const t of started.splice(0)) {
    await t.logic.cleanup();
  }
  consoleTracker.restore();
  vi.useRealTimers();
  vi.restoreAllMocks();
  assertNoUnexpectedConsoleCalls();
});

describe("WelcomeScreenLogic sidebar visibility load", () => {
  it("reads the stored visibility again after a restart", async () => {
    const t = await start({ initialize: false });
    await t.logic.initialize();
    const before = t.logic.state;
    await t.logic.cleanup();
    const visible = !before.mobileActionSidebarVisible;
    await t.app.background.welcome.setMobileActionSidebarVisibility(visible);

    await t.logic.initialize();
    await t.flush();

    expect(t.logic.state).toEqual({
      ...before,
      mobileActionSidebarVisible: visible,
    });
  });

  it("applies the stored visibility", async () => {
    const t = await start({ initialize: false });
    await t.app.background.welcome.setMobileActionSidebarVisibility(false);
    const initialState = { ...t.logic.state };

    await t.logic.initialize();

    expect(t.logic.state).toEqual({
      ...initialState,
      mobileActionSidebarVisible: false,
      loadSidebarVisibilityState: "success",
    });
    expect(t.viewModel().mobileActionSidebarVisible).toBe(false);
  });

  it("keeps the default when nothing is stored", async () => {
    const t = await start({ initialize: false });
    const read = vi.spyOn(
      t.app.background.welcome,
      "getMobileActionSidebarVisibility",
    );
    const initialState = { ...t.logic.state };

    await t.logic.initialize();

    expect(read).toHaveBeenCalledTimes(1);
    expect(t.logic.state).toEqual({
      ...initialState,
      loadSidebarVisibilityState: "success",
    });
  });

  it("records a failed load as an error state and reports it", async () => {
    const t = await start({ initialize: false });
    const failure = new Error("storage unavailable");
    vi.spyOn(
      t.app.background.welcome,
      "getMobileActionSidebarVisibility",
    ).mockRejectedValue(failure);
    const initialState = { ...t.logic.state };

    await t.logic.initialize();
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      loadSidebarVisibilityState: "error",
      loadSidebarVisibilityError: "storage unavailable",
    });
    expect(t.capturedErrors()).toEqual([failure]);
  });

  it("ignores a load that finishes after cleanup", async () => {
    const t = await start({ initialize: false });
    let resolveRead: (isVisible: boolean | null) => void = () => {};
    vi.spyOn(
      t.app.background.welcome,
      "getMobileActionSidebarVisibility",
    ).mockReturnValue(
      new Promise((resolve) => {
        resolveRead = resolve;
      }),
    );
    const initialState = { ...t.logic.state };

    await t.logic.initialize();
    expect(t.logic.state).toEqual({
      ...initialState,
      loadSidebarVisibilityState: "running",
    });
    await t.logic.cleanup();
    resolveRead(false);
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      loadSidebarVisibilityState: "running",
    });
  });

  it.each(["success", "failure"])(
    "ignores a previous sidebar read's %s after restart",
    async (outcome) => {
      const t = await start({ initialize: false });
      const welcome = t.app.background.welcome;
      const { asyncStorage } = t.app.storage;
      const sidebarKey = "memex-mobile-action-sidebar-visible-v1";
      await welcome.setMobileActionSidebarVisibility(true);
      const reached = Promise.withResolvers<string | null>();
      const release = Promise.withResolvers<void>();
      const getItem = asyncStorage.getItem.bind(asyncStorage);
      const read = vi
        .spyOn(asyncStorage, "getItem")
        .mockImplementation(async (key) => {
          if (key !== sidebarKey) return getItem(key);
          read.mockRestore();
          const value = await getItem(key);
          reached.resolve(value);
          await release.promise;
          return value;
        });
      await t.logic.initialize();
      expect(await reached.promise).toBe("true");
      await t.logic.cleanup();
      await welcome.setMobileActionSidebarVisibility(false);
      await t.logic.initialize();
      await t.flush();
      expect(t.logic.state.mobileActionSidebarVisible).toBe(false);
      expect(t.logic.state.loadSidebarVisibilityState).toBe("success");

      if (outcome === "success") release.resolve();
      else release.reject(new Error("storage unavailable"));
      await t.flush();

      expect(await asyncStorage.getItem(sidebarKey)).toBe("false");
      expect(t.logic.state.mobileActionSidebarVisible).toBe(false);
      expect(t.logic.state.loadSidebarVisibilityState).toBe("success");
      expect(t.capturedErrors()).toEqual([]);
    },
  );

  it("saves the user preference sent by the main web view", async () => {
    const t = await start();
    const write = vi.spyOn(
      t.app.background.welcome,
      "setMobileActionSidebarVisibility",
    );
    const initialState = { ...t.logic.state };

    t.viewModel().handleWebViewMessage(
      sidebarMessage(false, "user-preference"),
    );
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      mobileActionSidebarVisible: false,
      saveSidebarVisibilityState: "success",
    });
    expect(write.mock.calls).toEqual([[false]]);
    expect(
      await t.app.background.welcome.getMobileActionSidebarVisibility(),
    ).toBe(false);
  });

  it("saves a choice after a message reached the closed screen", async () => {
    const t = await start();
    await t.logic.cleanup();
    t.viewModel().handleWebViewMessage(
      sidebarMessage(false, "user-preference"),
    );
    await t.logic.initialize();
    await t.flush();

    t.viewModel().handleWebViewMessage(
      sidebarMessage(false, "user-preference"),
    );
    await t.flush();
    expect(await t.app.storage.asyncStorage.getItem(SIDEBAR_KEY)).toBe("false");
  });

  it("ignores a visibility message without the user-preference reason", async () => {
    const t = await start();
    const write = vi.spyOn(
      t.app.background.welcome,
      "setMobileActionSidebarVisibility",
    );
    const initialState = { ...t.logic.state };

    t.viewModel().handleWebViewMessage(sidebarMessage(false));
    await t.flush();

    expect(t.logic.state).toEqual(initialState);
    expect(write).not.toHaveBeenCalled();
  });

  it("ignores a visibility message from another origin", async () => {
    const t = await start();
    const write = vi.spyOn(
      t.app.background.welcome,
      "setMobileActionSidebarVisibility",
    );
    const initialState = { ...t.logic.state };

    t.viewModel().handleWebViewMessage(
      webViewMessage("https://other.example/page", {
        type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
        isVisible: false,
        reason: "user-preference",
      }),
    );
    await t.flush();

    expect(t.logic.state).toEqual(initialState);
    expect(write).not.toHaveBeenCalled();
  });

  it("keeps the new visibility and reports it when saving fails", async () => {
    const t = await start();
    const failure = new Error("disk full");
    vi.spyOn(
      t.app.background.welcome,
      "setMobileActionSidebarVisibility",
    ).mockRejectedValue(failure);
    const initialState = { ...t.logic.state };

    t.sendFromDashboard({
      type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
      isVisible: false,
      reason: "user-preference",
    });
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      mobileActionSidebarVisible: false,
      saveSidebarVisibilityState: "error",
      saveSidebarVisibilityError: "disk full",
    });
    expect(t.capturedErrors()).toEqual([failure]);
  });

  it.each(["success", "failure"])(
    "stores the latest preference made during a save that ends in %s",
    async (outcome) => {
      const t = await start();
      const { asyncStorage } = t.app.storage;
      const { reached, release } = holdNextSave(t);
      choose(t, false);
      expect(await reached).toBe("false");
      choose(t, true);
      choose(t, false);
      await t.flush();
      expect(t.logic.state.saveSidebarVisibilityState).toBe("running");

      const failure = new Error("disk full");
      if (outcome === "success") release.resolve();
      else release.reject(failure);
      await vi.waitFor(() =>
        expect(t.logic.state.saveSidebarVisibilityState).toBe("success"),
      );
      expect(await asyncStorage.getItem(SIDEBAR_KEY)).toBe("false");
      expect(t.capturedErrors()).toEqual(
        outcome === "success" ? [] : [failure],
      );
    },
  );

  it("keeps a preference made while the stored one is read", async () => {
    const t = await start({ initialize: false });
    const { asyncStorage } = t.app.storage;
    await asyncStorage.setItem(SIDEBAR_KEY, "true");
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const getItem = asyncStorage.getItem.bind(asyncStorage);
    const read = vi
      .spyOn(asyncStorage, "getItem")
      .mockImplementation(async (key) => {
        const value = await getItem(key);
        if (key !== SIDEBAR_KEY) return value;
        read.mockRestore();
        reached.resolve();
        await release.promise;
        return value;
      });
    await t.logic.initialize();
    await reached.promise;
    choose(t, false);
    await vi.waitFor(() =>
      expect(t.logic.state.saveSidebarVisibilityState).toBe("success"),
    );
    release.resolve();
    await t.flush();
    expect(await asyncStorage.getItem(SIDEBAR_KEY)).toBe("false");
    expect(t.logic.state.mobileActionSidebarVisible).toBe(false);
    expect(t.logic.state.loadSidebarVisibilityState).toBe("success");
  });

  it.each(["before", "after"])(
    "stores the latest choice made %s a restart while a save is pending",
    async (when) => {
      const t = await start();
      const { asyncStorage } = t.app.storage;
      await asyncStorage.setItem(SIDEBAR_KEY, "false");
      const { reached, release } = holdNextSave(t);
      choose(t, false);
      await reached;
      if (when === "before") choose(t, true);
      await t.logic.cleanup();
      await t.logic.initialize();
      if (when === "after") choose(t, true);
      await t.flush();
      const storedWhilePending = await asyncStorage.getItem(SIDEBAR_KEY);
      expect(t.logic.state.mobileActionSidebarVisible).toBe(true);

      release.resolve();
      expect(storedWhilePending).toBe("false");
      await vi.waitFor(async () =>
        expect(await asyncStorage.getItem(SIDEBAR_KEY)).toBe("true"),
      );
      expect(t.logic.state.mobileActionSidebarVisible).toBe(true);
    },
  );

  it.each(["success", "failure"])(
    "finishes an accepted sidebar preference save's %s after teardown and restart",
    async (outcome) => {
      const t = await start();
      const { asyncStorage } = t.app.storage;
      const { reached, release } = holdNextSave(t);

      t.sendFromDashboard({
        type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
        isVisible: false,
        reason: "user-preference",
      });
      expect(await reached).toBe("false");
      await t.logic.cleanup();

      const failure = new Error("disk full");
      if (outcome === "success") release.resolve();
      else release.reject(failure);
      await t.flush();

      if (outcome === "success") {
        expect(await asyncStorage.getItem(SIDEBAR_KEY)).toBe("false");
        expect(t.capturedErrors()).toEqual([]);
        await t.logic.initialize();
        await t.flush();
        expect(t.logic.state.mobileActionSidebarVisible).toBe(false);
        expect(t.logic.state.loadSidebarVisibilityState).toBe("success");
      } else {
        expect(await asyncStorage.getItem(SIDEBAR_KEY)).toBeNull();
        expect(t.capturedErrors()).toEqual([failure]);
        await t.logic.initialize();
        await t.flush();
        expect(t.logic.state.loadSidebarVisibilityState).toBe("success");
      }
    },
  );
});
