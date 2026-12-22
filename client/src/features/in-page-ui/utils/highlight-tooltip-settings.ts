import type { UserSettings } from "@app/common/features/users/types";

/** The default highlight colour of the user, or 1. */
export function getDefaultHighlightColor(
  settings: UserSettings | undefined,
): number {
  if (!settings?.highlightColors.localConfig.defaultColor) {
    return 1;
  }
  return settings.highlightColors.localConfig.defaultColor;
}
