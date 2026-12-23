import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import {
  DEFAULT_UI_THEME_PREFERENCE,
  type UIThemePreference,
} from "@/features/ui-theme/utils/ui-theme-bootstrap";

/** The stored theme of the user, or the default when none can be read. */
export async function loadStoredThemePreference(deps: {
  settings: Pick<
    BackgroundModuleRemoteInterfaces["settings"],
    "getLocalSetting"
  >;
  logger: LoggerServiceInterface;
}): Promise<UIThemePreference> {
  try {
    const storedTheme = await deps.settings.getLocalSetting("ui-theme");

    if (
      storedTheme === "light" ||
      storedTheme === "dark" ||
      storedTheme === "system"
    ) {
      return storedTheme;
    }
  } catch (error) {
    deps.logger.error("Failed to load initial theme", { error });
  }
  return DEFAULT_UI_THEME_PREFERENCE;
}
