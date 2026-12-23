import { RESULT_CARD_MENU_SHORTCUT_ACTION_IDS } from "./utils/top-level-helpers";
import {
  type KeyboardShortcut,
  type ShortcutActionId,
} from "@app/common/features/users/types";
type ResultCardShortcutActionSetting = {
  id: string;
  config: { enabled?: boolean; shortcut: KeyboardShortcut };
};
function getConfiguredResultCardActionShortcut(
  shortcutActions: readonly ResultCardShortcutActionSetting[],
  actionId: ShortcutActionId,
): KeyboardShortcut | null {
  if (!RESULT_CARD_MENU_SHORTCUT_ACTION_IDS.has(actionId)) {
    return null;
  }
  const shortcutAction = shortcutActions.find(
    (action) => action.id === actionId,
  );
  if (shortcutAction?.config.enabled !== true) {
    return null;
  }
  return shortcutAction.config.shortcut;
}
export function getConfiguredResultCardActionHotkey(
  shortcutActions: readonly ResultCardShortcutActionSetting[],
  actionId: ShortcutActionId,
): string[] {
  const shortcut = getConfiguredResultCardActionShortcut(
    shortcutActions,
    actionId,
  );
  if (shortcut == null) {
    return [];
  }
  return shortcut.slice(1);
}
