import { normalizeActionRibbonOrder } from "@app/common/features/core/utils/settings/user-settings-serialization";
import {
  type ActionRibbonItemId,
  SETTINGS_CONFIG,
  type SidebarTriggerLocalConfig,
  type UserSettings,
} from "@app/common/features/users/types";

export function setActionRibbonOrder(
  settings: UserSettings,
  order: ActionRibbonItemId[],
): UserSettings {
  const defaultSidebarTrigger = SETTINGS_CONFIG.inpageUi.find(
    (item) => item.id === "sidebarTrigger",
  );
  const nextOrder = normalizeActionRibbonOrder(order);
  return {
    ...settings,
    inpageUi: settings.inpageUi.map((item) => {
      if (item.id !== "sidebarTrigger") {
        return item;
      }
      const localConfig = item.localConfig as
        SidebarTriggerLocalConfig | undefined;
      const defaultLocalConfig = defaultSidebarTrigger?.localConfig as
        SidebarTriggerLocalConfig | undefined;
      return {
        ...item,
        localConfig: {
          position:
            localConfig?.position ?? defaultLocalConfig?.position ?? "bottom",
          size: localConfig?.size ?? defaultLocalConfig?.size ?? "medium",
          actionRibbonOrder: nextOrder,
        },
      };
    }),
  };
}
