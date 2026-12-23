import {
  DEFAULT_HIGHLIGHT_COLORS,
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";

type HighlightColorOption = { id: string; label: string; value: string };

/** The highlight tooltip setting of the user, or the default setting. */
export function getHighlightTooltipSetting(settings: UserSettings | undefined) {
  return (
    settings?.inpageUi.find((item) => item.id === "highlightTooltip") ??
    SETTINGS_CONFIG.inpageUi.find((item) => item.id === "highlightTooltip")
  );
}

/** The default highlight colour of the user, or 1. */
export function getDefaultHighlightColor(
  settings: UserSettings | undefined,
): number {
  if (!settings?.highlightColors.localConfig.defaultColor) {
    return 1;
  }
  return settings.highlightColors.localConfig.defaultColor;
}

/** The highlight colours as a list, from a list or a record of colours. */
export function toHighlightColorList(
  colors: NonNullable<UserSettings["highlightColors"]["config"]["colors"]>,
) {
  return Array.isArray(colors)
    ? colors
    : Object.values(colors as Record<string, HighlightColorOption>);
}

/** The colour value of the colour id, from the colours of the user. */
export function getHighlightColorValue(
  settings: UserSettings | undefined,
  colorId: number,
): string | undefined {
  const colors =
    settings?.highlightColors.config.colors ?? DEFAULT_HIGHLIGHT_COLORS;

  return toHighlightColorList(colors).find(
    (color) => Number(color.id) === colorId,
  )?.value;
}

/** The modifier key name in lower case, with aliases made the same. */
export function normalizeModifierKey(key: string): string {
  const lowerKey = key.toLowerCase();
  if (lowerKey === "control") {
    return "ctrl";
  }
  if (lowerKey === "cmd" || lowerKey === "command") {
    return "meta";
  }
  return lowerKey;
}

/** The first modifier key of the shortcut, or null when it has none. */
export function getShortcutPrimaryModifier(
  settings: UserSettings | undefined,
  shortcutId: string,
): string | null {
  const shortcutActions =
    settings?.shortcuts.actions ?? SETTINGS_CONFIG.shortcuts.actions;
  const shortcut = shortcutActions.find((action) => action.id === shortcutId)
    ?.config?.shortcut;
  const modifier = shortcut?.find((part) =>
    ["alt", "ctrl", "control", "meta", "cmd", "command", "shift"].includes(
      part.toLowerCase(),
    ),
  );

  return modifier ? normalizeModifierKey(modifier) : null;
}
