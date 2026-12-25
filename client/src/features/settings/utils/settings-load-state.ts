import type { TaskState } from "@app/common/features/core/logic/logic";
import type { SettingsLogicState } from "../ui/logic-state";
import type { SettingsGlobalLogicPluginState } from "../types";

/**
 * The load of the linked accounts, for the signed-in account. Until its
 * settings arrive, `pluginState` can hold those of the previous account.
 */
export function getLinkedAccountsLoadState({
  hasAccountSettings,
  pluginState: { settings, aiProviderConnectionsLoadState },
}: {
  hasAccountSettings: boolean;
  pluginState: Pick<
    SettingsGlobalLogicPluginState,
    "settings" | "aiProviderConnectionsLoadState"
  >;
}): TaskState {
  const isOfEarlierAccount = !hasAccountSettings && !!settings;
  return isOfEarlierAccount && aiProviderConnectionsLoadState !== "error"
    ? "running"
    : aiProviderConnectionsLoadState;
}

/**
 * Whether a page without settings waits for nothing more. The page and the
 * plugin load the settings on their own, and one of them is enough.
 */
export function hasSettingsLoadFailed(
  { loadSettingsState }: Pick<SettingsLogicState, "loadSettingsState">,
  {
    settingsLoadState,
    aiProviderConnectionsLoadState,
  }: Pick<
    SettingsGlobalLogicPluginState,
    "settingsLoadState" | "aiProviderConnectionsLoadState"
  >,
): boolean {
  const isWaiting =
    loadSettingsState === "pristine" ||
    [
      loadSettingsState,
      settingsLoadState,
      aiProviderConnectionsLoadState,
    ].includes("running");
  return (
    !isWaiting &&
    (loadSettingsState === "error" || settingsLoadState === "error")
  );
}
