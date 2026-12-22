import {
  applyUIThemeToDocument,
  getSystemUITheme,
  resolveUIThemePreference,
  subscribeToSystemUIThemeChange,
  type UITheme,
  type UIThemePreference,
} from "@/utils/ui-theme-bootstrap";
import {
  getBrowserDeviceInfoSnapshot,
  subscribeToBrowserDeviceInfo,
} from "@/features/ui-environment/device-info";
import { areCacheValuesEqual } from "./cache-equality";
import {
  MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
  createMobileShellColorThemeChangedMessage,
  isMobileShellColorThemeSyncMessage,
} from "@/features/mobile-browser/ui/mobile-browser-messages";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIPreferencesControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "emitSharedEvent"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "getThemeApplicationTarget"
  | "reportContentProcessingError"
  | "services"
  | "setSharedState"
>;

/**
 * Loads and applies the UI preferences: the color theme with its system and
 * mobile shell sync, the device info and the Ask AI debug flag.
 */
export class GlobalUIPreferencesController {
  constructor(private readonly deps: GlobalUIPreferencesControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private get currentInputs() {
    return this.deps.getInputs();
  }

  private unsubscribeResizeListener: (() => void) | null = null;
  private unsubscribeSystemThemeListener: (() => void) | null = null;
  private unsubscribeMobileShellThemeListener: (() => void) | null = null;

  /** Stops the resize and theme listeners on cleanup. */
  cleanUp(): void {
    this.unsubscribeResizeListener?.();
    this.unsubscribeSystemThemeListener?.();
    this.unsubscribeMobileShellThemeListener?.();
    this.unsubscribeResizeListener = null;
    this.unsubscribeSystemThemeListener = null;
    this.unsubscribeMobileShellThemeListener = null;
  }
  private askAiDebugPreference = false;

  private normalizeThemePreference(
    themePreference: UIThemePreference,
  ): UIThemePreference {
    if (
      !this.currentInputs.disableSystemThemeDetection ||
      themePreference !== "system"
    ) {
      return themePreference;
    }

    return this.currentInputs.initialTheme ?? "dark";
  }

  syncMobileThemeToNative(
    colorTheme: UITheme,
    colorThemePreference: UIThemePreference = colorTheme,
  ): void {
    if (!this.deps.services.globalUIBrowser.hasWindow()) {
      return;
    }

    const sendMessage =
      this.deps.services.globalUIBrowser.getNativeMessageSender();
    if (!sendMessage) {
      return;
    }

    try {
      sendMessage(
        JSON.stringify(
          createMobileShellColorThemeChangedMessage(
            colorTheme,
            colorThemePreference,
          ),
        ),
      );
    } catch {
      return;
    }
  }

  private applyTheme(theme: UITheme): void {
    applyUIThemeToDocument(theme, {
      target: this.deps.getThemeApplicationTarget(),
    });
  }

  private resolveThemePreference(themePreference: UIThemePreference): UITheme {
    return resolveUIThemePreference(themePreference, {
      disableSystemThemeDetection:
        this.currentInputs.disableSystemThemeDetection,
      fallbackTheme: this.currentInputs.initialTheme ?? "dark",
    });
  }

  loadPersistedUIState = async () => {
    try {
      const askAiDebugPreference =
        await this.deps.bgModules.globalUI.getAskAiDebugPreference();
      if (this.signal.aborted) return;
      this.askAiDebugPreference = askAiDebugPreference;
    } catch (error) {
      this.deps.reportContentProcessingError(
        error,
        "load-ask-ai-debug-preference",
      );
      if (this.signal.aborted) return;
      this.deps.emitSharedEvent({
        type: "showError",
        errorCategory: "yellow",
        message: "Could not load the Ask AI debug preference.",
      });
    }

    if (this.currentInputs.skipStoredThemePreferenceRead) {
      return;
    }

    try {
      const storedThemePreference =
        await this.deps.bgModules.settings.getLocalSetting("ui-theme");
      if (this.signal.aborted) return;
      if (
        storedThemePreference === "light" ||
        storedThemePreference === "dark" ||
        storedThemePreference === "system"
      ) {
        const themePreference = this.normalizeThemePreference(
          storedThemePreference,
        );
        const resolvedTheme = this.resolveThemePreference(themePreference);
        this.applyTheme(resolvedTheme);
        this.deps.setSharedState({
          colorTheme: resolvedTheme,
          colorThemePreference: themePreference,
        });
      }
    } catch (error) {
      this.deps.reportContentProcessingError(error, "load-theme-preference");
      if (this.signal.aborted) return;
      this.deps.emitSharedEvent({
        type: "showError",
        errorCategory: "yellow",
        message: "Could not load the saved theme preference.",
      });
    }
  };

  setupResizeListener() {
    this.unsubscribeResizeListener?.();
    const handleDeviceInfoChange = () => {
      const nextDeviceInfo = getBrowserDeviceInfoSnapshot();
      // Keep the current object when the values are the same, so the
      // readers of deviceInfo do not re-render.
      const deviceInfo = areCacheValuesEqual(
        this.state.deviceInfo,
        nextDeviceInfo,
      )
        ? this.state.deviceInfo
        : nextDeviceInfo;
      const isMobile =
        deviceInfo.isMobileAppWebView === true
          ? deviceInfo.presentation === "touch"
          : deviceInfo.viewportWidth <= 600;
      if (
        deviceInfo === this.state.deviceInfo &&
        isMobile === this.state.isMobile
      ) {
        return;
      }

      this.deps.setSharedState({ deviceInfo, isMobile });
    };

    handleDeviceInfoChange();
    this.unsubscribeResizeListener = subscribeToBrowserDeviceInfo(
      handleDeviceInfoChange,
    );
  }

  setupSystemThemeListener() {
    this.unsubscribeSystemThemeListener?.();
    if (this.currentInputs.disableSystemThemeDetection) {
      return;
    }
    const syncSystemTheme = () => {
      if (this.state.colorThemePreference !== "system") {
        return;
      }

      const nextTheme = getSystemUITheme();
      if (nextTheme === this.state.colorTheme) return;
      this.applyTheme(nextTheme);
      this.deps.setSharedState({ colorTheme: nextTheme });
      this.syncMobileThemeToNative(nextTheme, "system");
    };
    this.unsubscribeSystemThemeListener =
      subscribeToSystemUIThemeChange(syncSystemTheme);
    syncSystemTheme();
  }

  private applyMobileSystemThemeFromNative(colorTheme: UITheme): void {
    if (this.state.colorThemePreference !== "system") {
      return;
    }

    this.applyTheme(colorTheme);
    this.deps.setSharedState({
      colorTheme,
    });
  }

  setupMobileShellThemeListener() {
    this.unsubscribeMobileShellThemeListener?.();
    if (!this.deps.services.globalUIBrowser.hasWindow()) {
      return;
    }

    const handleMobileShellThemeSync = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!isMobileShellColorThemeSyncMessage(detail)) {
        return;
      }

      this.applyMobileSystemThemeFromNative(detail.colorTheme);
    };

    this.unsubscribeMobileShellThemeListener =
      this.deps.services.globalUIBrowser.listenToWindowEvent(
        MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
        handleMobileShellThemeSync,
      );
  }

  toggleColorTheme = async () => {
    const nextTheme = this.state.colorTheme === "light" ? "dark" : "light";

    if (this.state.colorThemePreference === "system") {
      this.applyTheme(nextTheme);
      this.deps.setSharedState({
        colorTheme: nextTheme,
      });
      this.syncMobileThemeToNative(nextTheme, this.state.colorThemePreference);
      return;
    }

    await this.setColorThemePreference(nextTheme);
  };

  setColorThemePreference = async (themePreference: UIThemePreference) => {
    const normalizedThemePreference =
      this.normalizeThemePreference(themePreference);
    const resolvedTheme = this.resolveThemePreference(
      normalizedThemePreference,
    );

    this.applyTheme(resolvedTheme);
    this.deps.setSharedState({
      colorTheme: resolvedTheme,
      colorThemePreference: normalizedThemePreference,
    });
    this.syncMobileThemeToNative(resolvedTheme, normalizedThemePreference);
    await this.deps.bgModules.settings.setLocalSetting(
      "ui-theme",
      normalizedThemePreference,
    );
  };

  isAskAiDebugEnabled(): boolean {
    return (
      this.askAiDebugPreference ||
      (
        globalThis as typeof globalThis & {
          __MEMEX_DEBUG_ASK_AI?: boolean;
        }
      ).__MEMEX_DEBUG_ASK_AI === true
    );
  }
}
