import {
  MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE,
  type MobileVibrationPattern,
  type MobileVibrationRequestMessage,
} from "./services/types";
import {
  MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
  MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT,
  MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE,
  MOBILE_SHELL_RPC_MODULE_NAME,
  type MobileContentScriptRpcEventMessage,
  type MobileShellColorThemeChangedPayload,
  type MobileShellColorThemeSyncMessage,
} from "./types";

export * from "./services/types";
export * from "./types";

export function isMobileShellColorThemeSyncMessage(
  value: unknown,
): value is MobileShellColorThemeSyncMessage {
  const message = value as Partial<MobileShellColorThemeSyncMessage>;

  return (
    message != null &&
    typeof message === "object" &&
    message.type === MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE &&
    (message.colorTheme === "light" || message.colorTheme === "dark") &&
    message.colorThemePreference === "system"
  );
}

export function createMobileShellColorThemeChangedMessage(
  colorTheme: MobileShellColorThemeChangedPayload["colorTheme"],
  colorThemePreference: MobileShellColorThemeChangedPayload["colorThemePreference"] = colorTheme,
): MobileContentScriptRpcEventMessage {
  return {
    type: MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
    event: {
      type: "RPC_EVENT",
      moduleName: MOBILE_SHELL_RPC_MODULE_NAME,
      event: MOBILE_SHELL_COLOR_THEME_CHANGED_EVENT,
      args: [{ colorTheme, colorThemePreference }],
    },
  };
}

export function createMobileVibrationRequestMessage(
  pattern: MobileVibrationPattern,
): MobileVibrationRequestMessage {
  return {
    type: MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE,
    pattern,
  };
}
