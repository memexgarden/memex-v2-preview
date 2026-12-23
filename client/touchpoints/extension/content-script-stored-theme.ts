import { Effect, Result } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import {
  DEFAULT_UI_THEME_PREFERENCE,
  type UIThemePreference,
} from "@/features/ui-theme/utils/ui-theme-bootstrap";

/** The stored theme of the user, or the default when none can be read. */
export function loadStoredThemePreference(deps: {
  settings: Pick<
    BackgroundModuleRemoteInterfaces["settings"],
    "getLocalSetting"
  >;
  logger: LoggerServiceInterface;
}): Effect.Effect<UIThemePreference> {
  return Effect.gen(function* () {
    const theme = yield* Effect.result(
      Effect.tryPromise({
        try: () => deps.settings.getLocalSetting("ui-theme"),
        catch: (error) => error,
      }),
    );
    if (Result.isFailure(theme)) {
      deps.logger.error("Failed to load initial theme", {
        error: theme.failure,
      });
      return DEFAULT_UI_THEME_PREFERENCE;
    }
    const value = theme.success;
    return value === "light" || value === "dark" || value === "system"
      ? value
      : DEFAULT_UI_THEME_PREFERENCE;
  });
}
