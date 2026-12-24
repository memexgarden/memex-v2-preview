// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMobileShellColorThemeChangedMessage,
  createMobileShellColorThemeSyncMessage,
} from "@app/common/features/mobile-browser/utils/mobile-browser-messages";
import { MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT } from "@app/common/features/mobile-browser/types";
import { setupLoadedGlobalUILogicTest } from "./test-fixtures/global-ui-harness";

type WindowWithNativeBridge = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
};

afterEach(() => {
  delete (window as WindowWithNativeBridge).ReactNativeWebView;
});

function settingsRemote(storedTheme: unknown) {
  const setLocalSetting = vi.fn(async () => undefined);
  return {
    setLocalSetting,
    remote: {
      settings: {
        getLocalSetting: async () => storedTheme,
        setLocalSetting,
      },
    },
  };
}

describe("global UI theme", () => {
  it("applies the stored theme preference on load", async () => {
    const { remote } = settingsRemote("light");
    const { globalLogic } = await setupLoadedGlobalUILogicTest({
      remote,
      initialInputs: { skipStoredThemePreferenceRead: false },
    });

    expect(globalLogic.state.colorTheme).toBe("light");
    expect(globalLogic.state.colorThemePreference).toBe("light");
  });

  it("uses the fallback theme for a stored system preference when system detection is off", async () => {
    const { remote } = settingsRemote("system");
    const { globalLogic } = await setupLoadedGlobalUILogicTest({
      remote,
      initialInputs: { skipStoredThemePreferenceRead: false },
    });

    expect(globalLogic.state.colorTheme).toBe("dark");
    expect(globalLogic.state.colorThemePreference).toBe("dark");
  });

  it("reports a failed read of the stored theme preference", async () => {
    const { globalLogic, capturedErrors } = await setupLoadedGlobalUILogicTest({
      remote: {
        settings: {
          getLocalSetting: async () => {
            throw new Error("storage unavailable");
          },
        },
      },
      initialInputs: { skipStoredThemePreferenceRead: false },
    });

    expect(capturedErrors).toContainEqual(
      expect.objectContaining({
        type: "captureError",
        options: { context: "load-theme-preference", errorClass: "yellow" },
      }),
    );
    expect(globalLogic.state.loadState).toBe("success");
  });

  it("stores a new theme preference and tells the mobile shell", async () => {
    const postMessage = vi.fn();
    (window as WindowWithNativeBridge).ReactNativeWebView = { postMessage };
    const { remote, setLocalSetting } = settingsRemote(undefined);
    const { globalLogic } = await setupLoadedGlobalUILogicTest({ remote });

    await globalLogic.setColorThemePreference("system");

    expect(globalLogic.state.colorTheme).toBe("dark");
    expect(globalLogic.state.colorThemePreference).toBe("dark");
    expect(setLocalSetting).toHaveBeenCalledWith("ui-theme", "dark");
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify(createMobileShellColorThemeChangedMessage("dark", "dark")),
    );
  });

  it("stores a theme preference set through the theme preference reader", async () => {
    const { remote, setLocalSetting } = settingsRemote(undefined);
    const { globalLogic } = await setupLoadedGlobalUILogicTest({ remote });

    await globalLogic.themePreferenceReader.setPreference("light");

    expect(globalLogic.themePreferenceReader.state.colorThemePreference).toBe(
      "light",
    );
    expect(setLocalSetting).toHaveBeenCalledWith("ui-theme", "light");
  });

  it("follows the mobile shell theme while the preference is system", async () => {
    const { remote, setLocalSetting } = settingsRemote("system");
    const { globalLogic } = await setupLoadedGlobalUILogicTest({
      remote,
      initialInputs: {
        skipStoredThemePreferenceRead: false,
        disableSystemThemeDetection: false,
      },
    });
    expect(globalLogic.state.colorThemePreference).toBe("system");

    window.dispatchEvent(
      new CustomEvent(MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT, {
        detail: createMobileShellColorThemeSyncMessage("dark"),
      }),
    );
    expect(globalLogic.state.colorTheme).toBe("dark");
    window.dispatchEvent(
      new CustomEvent(MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT, {
        detail: createMobileShellColorThemeSyncMessage("light"),
      }),
    );
    expect(globalLogic.state.colorTheme).toBe("light");

    await globalLogic.toggleColorTheme();
    expect(globalLogic.state.colorTheme).toBe("dark");
    expect(globalLogic.state.colorThemePreference).toBe("system");
    expect(setLocalSetting).not.toHaveBeenCalled();
  });

  it("shows a failed save of the system theme after a toggle that stores nothing", async () => {
    const save = Promise.withResolvers<void>();
    const setLocalSetting = vi.fn(() => save.promise);
    const { globalLogic } = await setupLoadedGlobalUILogicTest({
      remote: { settings: { setLocalSetting } },
      initialInputs: { disableSystemThemeDetection: false },
    });
    const errors: unknown[] = [];
    globalLogic.events.listen((event) => {
      if (event.type === "showError") errors.push(event);
    });

    const choice = globalLogic.setColorThemePreference("system");
    await globalLogic.toggleColorTheme();
    save.reject(new Error("Storage is full"));
    await choice;

    expect(setLocalSetting).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([
      expect.objectContaining({
        errorCategory: "red",
        message: expect.stringContaining("Could not save your theme."),
      }),
    ]);
  });

  it("ignores the mobile shell theme for a fixed preference", async () => {
    const { remote } = settingsRemote("light");
    const { globalLogic } = await setupLoadedGlobalUILogicTest({
      remote,
      initialInputs: { skipStoredThemePreferenceRead: false },
    });

    window.dispatchEvent(
      new CustomEvent(MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT, {
        detail: createMobileShellColorThemeSyncMessage("dark"),
      }),
    );

    expect(globalLogic.state.colorTheme).toBe("light");
  });

  it("updates the device info when the window resizes", async () => {
    const { globalLogic } = await setupLoadedGlobalUILogicTest();
    expect(globalLogic.state.deviceInfo.viewportWidth).toBe(window.innerWidth);
    const originalWidth = window.innerWidth;

    try {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 500,
      });
      window.dispatchEvent(new Event("resize"));

      await vi.waitFor(() => {
        expect(globalLogic.state.deviceInfo.viewportWidth).toBe(500);
      });
      expect(globalLogic.state.isMobile).toBe(true);
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: originalWidth,
      });
      window.dispatchEvent(new Event("resize"));
    }
  });
});
