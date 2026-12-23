import type { ReactNode } from "react";
import { KeyDisplay } from "@/features/core/ui/components/key-display";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type {
  SETTINGS_CONFIG,
  ShortcutActionId,
} from "@app/common/features/users/types";
import type { DashboardDisplayContext } from "../../utils/action-bar-layout";

function getActionShortcutKeys(
  shortcutSettings: typeof SETTINGS_CONFIG.shortcuts,
  shortcutId?: ShortcutActionId,
) {
  if (!shortcutId || !shortcutSettings.config.enabled) {
    return null;
  }
  const action = shortcutSettings.actions.find(
    (shortcutAction) => shortcutAction.id === shortcutId,
  );
  if (!action?.config.enabled) {
    return null;
  }
  return action.config.shortcut;
}

export function getDashboardActionBarTooltips(params: {
  shortcutSettings: typeof SETTINGS_CONFIG.shortcuts;
  displayContext: DashboardDisplayContext;
  canOpenSideColumn: boolean;
  savePageButtonShowsDelete: boolean;
  isPageSaved: boolean;
}) {
  const {
    shortcutSettings,
    displayContext,
    canOpenSideColumn,
    savePageButtonShowsDelete,
    isPageSaved,
  } = params;
  const getActionShortcutTooltip = (
    label: string,
    shortcutId?: ShortcutActionId,
    bottomLine?: ReactNode,
  ) => {
    const shortcutKeys = getActionShortcutKeys(shortcutSettings, shortcutId);
    if (shortcutKeys == null && bottomLine == null) {
      return label;
    }
    return (
      <div className={"flex flex-col items-center gap-1"}>
        <span>{label}</span>
        {shortcutKeys != null ? (
          <div>
            <KeyDisplay keys={shortcutKeys} />
          </div>
        ) : null}
        {bottomLine}
      </div>
    );
  };
  const getSharedSidebarActionTooltip = (
    label: string,
    shortcutId?: ShortcutActionId,
    bottomLine?: ReactNode,
  ) =>
    displayContext === "sidebar"
      ? getActionShortcutTooltip(label, shortcutId, bottomLine)
      : label;
  const savePageTooltip = getSharedSidebarActionTooltip(
    savePageButtonShowsDelete ? "Delete" : isPageSaved ? "Saved" : "Save Page",
    "savePage",
    !savePageButtonShowsDelete && !isPageSaved ? (
      <div>
        <span>+</span>
        <KeyDisplay keys={["Shift"]} />
        <span>for all open tabs</span>
      </div>
    ) : undefined,
  );
  const tagPageTooltip = getSharedSidebarActionTooltip(
    "Add tags to page",
    "addTag",
  );
  const notesTooltip = getSharedSidebarActionTooltip("Show notes", "showNotes");
  const searchTooltip =
    displayContext === "sidebar"
      ? getSharedSidebarActionTooltip("My Library", "search")
      : "My Library";
  const askTooltip =
    displayContext === "sidebar" ? (
      getSharedSidebarActionTooltip(
        "Ask",
        "askAi",
        <div>
          <span>+</span>
          <KeyDisplay keys={["Shift"]} />
          <span>for custom prompt</span>
        </div>,
      )
    ) : !canOpenSideColumn ? (
      "Ask AI"
    ) : (
      <div className={"flex flex-col items-start text-left gap-0.5"}>
        <span>Ask AI</span>
        <span className={cn(true, "text-muted-foreground")}>
          +
          <KeyDisplay keys={["Shift"]} />
          for new column
        </span>
      </div>
    );
  return {
    savePageTooltip,
    tagPageTooltip,
    notesTooltip,
    searchTooltip,
    askTooltip,
  };
}
