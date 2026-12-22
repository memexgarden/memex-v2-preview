import { HighlightColorPicker } from "@/features/in-page-ui/ui/highlighting-tooltip/highlight-color-picker";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import type { Placement } from "@/features/core/ui/components/overlay";
import { Switch as ToggleSwitch } from "@/features/core/ui/coss/switch";
import type { ComponentProps, ReactNode } from "react";
import { ACTION_BAR_TOOLTIP_OFFSET_PX } from "../../utils/sidebar-constants";
import type { SidebarLogic } from "./sidebar-logic";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

export const SidebarAutoHighlightRibbonControl = ({
  logic,
  viewLogic,
  highlightColorsArray,
  defaultHighlightColorId,
  isAutoHighlightColorPickerOpen,
  portalRoot,
  autoHighlightToggleTooltip,
  actionBarTooltipPlacement,
}: {
  logic: SidebarLogic;
  viewLogic: SidebarViewPlugin;
  highlightColorsArray: ComponentProps<typeof HighlightColorPicker>["colors"];
  defaultHighlightColorId: number;
  isAutoHighlightColorPickerOpen: boolean;
  portalRoot: HTMLElement | undefined;
  autoHighlightToggleTooltip: ReactNode;
  actionBarTooltipPlacement: Placement;
}) => {
  const autoHighlightToggleSwitch = (
    <ToggleSwitch
      checked
      aria-label="Deactivate auto-highlighter"
      onClick={(event) => event.stopPropagation()}
      onCheckedChange={() => logic.toggleAutoHighlightMode()}
    />
  );
  return (
    <div className={"inline-flex items-center justify-between gap-3 min-h-8"}>
      <HighlightColorPicker
        colors={highlightColorsArray}
        selectedColorId={defaultHighlightColorId}
        isOpen={isAutoHighlightColorPickerOpen}
        onToggle={() => viewLogic.toggleAutoHighlightColorPicker()}
        onClose={() => viewLogic.setAutoHighlightColorPickerOpen(false)}
        onSelectColor={viewLogic.selectAutoHighlightColor}
        portalRoot={portalRoot}
        overlayId="auto-highlight-color-picker"
        swatchSizePx={16}
      />
      <span
        className={"text-foreground text-sm font-medium  whitespace-nowrap"}
      >
        Auto-Highlighter
      </span>
      {autoHighlightToggleTooltip == null ? (
        autoHighlightToggleSwitch
      ) : (
        <LazyTooltip
          render={autoHighlightToggleSwitch}
          portalContainer={portalRoot}
          placement={actionBarTooltipPlacement}
          sideOffset={ACTION_BAR_TOOLTIP_OFFSET_PX}
          content={autoHighlightToggleTooltip}
        />
      )}
    </div>
  );
};
