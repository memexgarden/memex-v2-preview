import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import { useLogic } from "@/features/core/logic/use-logic";
import { SearchSelectOverlayLogic } from "@/features/core/ui/components/search-select-overlay/search-select-overlay-logic";
import type { SearchFilterSidebarLogic } from "./search-filter-sidebar-logic";
import type { SearchFilterSidebarLogicState } from "./search-filter-sidebar-logic-state";

/** The overlays of the Time Range section: the relative range menu and the custom range unit select. */
export function useRelativeTimeRangeOverlays({
  logic,
  state,
}: {
  logic: SearchFilterSidebarLogic;
  state: SearchFilterSidebarLogicState;
}) {
  const { isRelativeTimeRangeOpen, relativeTimeRangeButtonElement } = state;
  const relativeRangeOverlay = useResponsiveOverlay({
    kind: "menu",
    isOpen: !!(
      isRelativeTimeRangeOpen && relativeTimeRangeButtonElement != null
    ),
    onClose: logic.closeRelativeTimeRange,
    targetRef: relativeTimeRangeButtonElement,
    placement: "bottom-start",
    offset: 10,
    portalContainer: undefined,
  });

  const unitSelectOverlayLogic = useLogic({
    LogicClass: SearchSelectOverlayLogic,
    deps: {},
  });
  const unitSelectOverlay = useResponsiveOverlay({
    kind: "select",
    isOpen: unitSelectOverlayLogic.state.isOpen,
    onClose: unitSelectOverlayLogic.logic.close,
  });
  return {
    relativeRangeOverlay,
    unitSelectOverlay,
    openUnitSelectOverlay: unitSelectOverlayLogic.logic.open,
  };
}
