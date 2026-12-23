import type { ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { KeyDisplay } from "@/features/core/ui/components/key-display";
import type { ShortcutActionId } from "@app/common/features/users/types";
import type { SidebarLogicDependencies } from "./logic-state";

type SidebarShortcuts = NonNullable<
  SidebarLogicDependencies["globalLogic"]["plugins"]["settings"]["state"]["settings"]
>["shortcuts"];

function getActionShortcutKeys(
  shortcuts: SidebarShortcuts | undefined,
  shortcutId?: ShortcutActionId,
) {
  if (!shortcutId || !shortcuts?.config.enabled) {
    return null;
  }

  const action = shortcuts.actions.find((a) => a.id === shortcutId);
  if (!action || !action.config.enabled) {
    return null;
  }

  return action.config.shortcut;
}

export const createSidebarActionTooltips = ({
  shouldHideActionBarTooltips,
  shortcutsSettings,
}: {
  shouldHideActionBarTooltips: boolean;
  shortcutsSettings: SidebarShortcuts | undefined;
}) => {
  const getTooltip = (
    label: string,
    shortcutId?: ShortcutActionId,
    bottomLine?: ReactNode,
  ) => {
    if (shouldHideActionBarTooltips) {
      return undefined;
    }

    const shortcutKeys = getActionShortcutKeys(shortcutsSettings, shortcutId);
    if (shortcutKeys == null && bottomLine == null) {
      return label;
    }

    return (
      <span className={cn("flex flex-col gap-1 items-center", undefined)}>
        <span>{label}</span>
        {shortcutKeys != null ? (
          <span className={cn("inline-flex items-center gap-1.5", undefined)}>
            <KeyDisplay keys={shortcutKeys} />
          </span>
        ) : null}
        {bottomLine}
      </span>
    );
  };
  const getStaticTooltip = (label: string) =>
    shouldHideActionBarTooltips ? undefined : label;
  const getAutoHighlightToggleTooltip = () => {
    if (shouldHideActionBarTooltips) {
      return undefined;
    }

    const action = shortcutsSettings?.actions.find(
      (shortcutAction) => shortcutAction.id === "createHighlight",
    );
    if (!action?.config.enabled) {
      return "Deactivate auto-highlighter";
    }

    const keys = action.config.shortcut;
    return (
      <span className={cn("flex flex-col gap-1 items-center", undefined)}>
        <span>Deactivate auto-highlighter</span>
        <span className={cn("inline-flex items-center gap-1.5", undefined)}>
          <KeyDisplay keys={[...keys, keys[keys.length - 1]]} />
        </span>
      </span>
    );
  };
  const getSearchTooltip = () =>
    getTooltip(
      "Search",
      "search",
      <span className={cn("inline-flex items-center gap-1.5", undefined)}>
        <span>+</span>
        <KeyDisplay keys={["Shift"]} />
        <span>for dashboard</span>
      </span>,
    );
  const getAskTooltip = () =>
    getTooltip(
      "Ask",
      "askAi",
      <span className={cn("inline-flex items-center gap-1.5", undefined)}>
        <span>+</span>
        <KeyDisplay keys={["Shift"]} />
        <span>for custom prompt</span>
      </span>,
    );
  return {
    getTooltip,
    getStaticTooltip,
    getAutoHighlightToggleTooltip,
    getSearchTooltip,
    getAskTooltip,
  };
};
