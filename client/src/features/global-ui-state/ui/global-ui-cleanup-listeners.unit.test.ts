// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMobileShellColorThemeSyncMessage } from "@app/common/features/mobile-browser/utils/mobile-browser-messages";
import { MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT } from "@app/common/features/mobile-browser/types";
import { setupLoadedGlobalUILogicTest } from "./test-fixtures/global-ui-harness";

type LoadedHarness = Awaited<ReturnType<typeof setupLoadedGlobalUILogicTest>>;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * Cleans up the Logic and starts it again without a new global state load,
 * so the new run adds no listeners. The new run takes state updates and
 * events, so a listener that the cleanup left in place shows its effect.
 */
async function restartWithoutLoad(harness: LoadedHarness) {
  await harness.globalLogic.cleanup();
  await harness.globalLogic.initialize();
  const events: Array<{ type: string }> = [];
  harness.globalLogic.events.listen((event) => {
    events.push(event as { type: string });
  });
  return events;
}

function settingsRemote(storedTheme: unknown) {
  return {
    settings: {
      getLocalSetting: async () => storedTheme,
      setLocalSetting: async () => undefined,
    },
  };
}

/** Lets queued listeners and frame callbacks run. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

function setInnerWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  window.dispatchEvent(new Event("resize"));
}

/** A `matchMedia` whose dark color scheme the test changes. */
function stubDarkColorScheme() {
  const listeners = new Set<() => void>();
  let dark = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    get matches() {
      return query.includes("dark") ? dark : false;
    },
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => {
      if (query.includes("dark")) listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      listeners.delete(listener);
    },
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => true,
  }));
  return (nextDark: boolean) => {
    dark = nextDark;
    for (const listener of listeners) listener();
  };
}

describe("global UI cleanup of listeners", () => {
  it("stops handling Escape", async () => {
    const harness = await setupLoadedGlobalUILogicTest();
    const close = vi.fn();
    harness.globalLogic.registerOverlay({ id: "overlay-1", close });
    const pressEscape = () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
      );

    pressEscape();
    expect(close).toHaveBeenCalledTimes(1);

    await restartWithoutLoad(harness);
    pressEscape();

    expect(close).toHaveBeenCalledTimes(1);
  });

  it("stops handling Escape when the demo library does not close", async () => {
    const dispose = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("Demo storage failed"))
      .mockResolvedValue(undefined);
    const { globalLogic } = await setupLoadedGlobalUILogicTest({
      disposeDemoContext: dispose,
    });
    const close = vi.fn();
    globalLogic.registerOverlay({ id: "overlay-1", close });

    await expect(globalLogic.cleanup()).rejects.toThrow("Logic cleanup failed");
    await globalLogic.initialize();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    );

    expect(close).not.toHaveBeenCalled();
  });

  it("stops following the window size", async () => {
    const harness = await setupLoadedGlobalUILogicTest();
    const originalWidth = window.innerWidth;
    try {
      setInnerWidth(500);
      await vi.waitFor(() => {
        expect(harness.globalLogic.state.deviceInfo.viewportWidth).toBe(500);
      });

      await restartWithoutLoad(harness);
      setInnerWidth(400);
      await settle();

      expect(harness.globalLogic.state.deviceInfo.viewportWidth).toBe(500);
    } finally {
      setInnerWidth(originalWidth);
    }
  });

  it("stops following the system theme", async () => {
    const setDark = stubDarkColorScheme();
    const harness = await setupLoadedGlobalUILogicTest({
      remote: settingsRemote("system"),
      initialInputs: {
        skipStoredThemePreferenceRead: false,
        disableSystemThemeDetection: false,
      },
    });

    setDark(true);
    expect(harness.globalLogic.state.colorTheme).toBe("dark");

    await restartWithoutLoad(harness);
    setDark(false);

    expect(harness.globalLogic.state.colorTheme).toBe("dark");
  });

  it("stops following the mobile shell theme", async () => {
    const harness = await setupLoadedGlobalUILogicTest({
      remote: settingsRemote("system"),
      initialInputs: {
        skipStoredThemePreferenceRead: false,
        disableSystemThemeDetection: false,
      },
    });
    const syncShellTheme = (theme: "dark" | "light") =>
      window.dispatchEvent(
        new CustomEvent(MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT, {
          detail: createMobileShellColorThemeSyncMessage(theme),
        }),
      );

    syncShellTheme("dark");
    expect(harness.globalLogic.state.colorTheme).toBe("dark");

    await restartWithoutLoad(harness);
    syncShellTheme("light");

    expect(harness.globalLogic.state.colorTheme).toBe("dark");
  });

  it("stops blocking the tab from unloading", async () => {
    const harness = await setupLoadedGlobalUILogicTest();
    const probeUnload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    let finishProcess: () => void = () => {};
    const process = harness.globalLogic.runWithTabBlocking(
      () =>
        new Promise<void>((resolve) => {
          finishProcess = resolve;
        }),
    );
    expect(probeUnload()).toBe(true);

    await restartWithoutLoad(harness);

    expect(probeUnload()).toBe(false);
    finishProcess();
    await process;
  });

  it("stops forwarding background events", async () => {
    const harness = await setupLoadedGlobalUILogicTest();

    harness.emitters.pageInteractions.emit({ type: "queuedSavesReplayed" });
    await vi.waitFor(() => {
      expect(harness.events).toContainEqual({ type: "queuedSavesReplayed" });
    });

    const events = await restartWithoutLoad(harness);
    harness.emitters.pageInteractions.emit({ type: "queuedSavesReplayed" });
    await settle();

    expect(events).not.toContainEqual({ type: "queuedSavesReplayed" });
  });

  it("stops serving its remote interface", async () => {
    const harness = await setupLoadedGlobalUILogicTest();
    expect(harness.logicRpcTransport.registry.size).toBeGreaterThan(0);

    await harness.globalLogic.cleanup();

    expect(harness.logicRpcTransport.registry.size).toBe(0);
  });

  it("stops the save notification timer", async () => {
    const harness = await setupLoadedGlobalUILogicTest();
    vi.useFakeTimers();

    harness.globalLogic.showSaveNotification({
      type: "image",
      status: "success",
    });
    await restartWithoutLoad(harness);
    vi.advanceTimersByTime(5000);

    expect(harness.globalLogic.state.saveNotification).toMatchObject({
      status: "success",
      closing: false,
    });
  });
});
