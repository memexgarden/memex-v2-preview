import { normalizeActionRibbonOrder } from "@app/common/features/users/settings-storage";
import {
  DEFAULT_ACTION_RIBBON_ORDER,
  DEFAULT_HIGHLIGHT_COLORS,
  type SidebarTriggerLocalConfig,
} from "@app/common/features/users/types";
import type { SidebarLogicDependencies } from "./logic-state";
import type { SidebarLogicState } from "./logic-state";

type SidebarSettings = NonNullable<
  SidebarLogicDependencies["globalLogic"]["plugins"]["settings"]["state"]["settings"]
>;

export const resolveSidebarSettingValues = ({
  highlightColorsSetting,
  inpageUiSettings,
  stateActionRibbonOrder,
}: {
  highlightColorsSetting: SidebarSettings["highlightColors"] | undefined;
  inpageUiSettings: SidebarSettings["inpageUi"] | undefined;
  stateActionRibbonOrder: SidebarLogicState["actionRibbonOrder"];
}) => {
  const highlightColors =
    highlightColorsSetting?.config?.colors ?? DEFAULT_HIGHLIGHT_COLORS;
  const highlightColorsArray = Array.isArray(highlightColors)
    ? highlightColors
    : Object.values(
        highlightColors as Record<
          number,
          { id: string; label: string; value: string }
        >,
      );
  const defaultHighlightColorId =
    highlightColorsSetting?.localConfig?.defaultColor ?? 1;
  const sidebarTriggerSetting = inpageUiSettings?.find(
    (item) => item.id === "sidebarTrigger",
  );
  const configuredActionRibbonOrder = (
    sidebarTriggerSetting?.localConfig as SidebarTriggerLocalConfig | undefined
  )?.actionRibbonOrder;
  const actionRibbonOrder = normalizeActionRibbonOrder(
    stateActionRibbonOrder ??
      configuredActionRibbonOrder ??
      DEFAULT_ACTION_RIBBON_ORDER,
  );
  const sidebarModeSetting = inpageUiSettings?.find(
    (item) => item.id === "sidebarMode",
  );
  const triggerPosition =
    (sidebarTriggerSetting?.localConfig as { position?: "top" | "bottom" })
      ?.position ?? "bottom";
  const triggerSize =
    (
      sidebarTriggerSetting?.localConfig as {
        size?: "small" | "medium" | "large";
      }
    )?.size ?? "medium";
  return {
    highlightColorsArray,
    defaultHighlightColorId,
    sidebarTriggerSetting,
    actionRibbonOrder,
    sidebarModeSetting,
    triggerPosition,
    triggerSize,
  };
};
