import type { getDashboardSearchBarLayout } from "./dashboard-search-bar-layout";
import { SearchGridColumnDropdownLogic } from "./search-grid-column-dropdown-logic";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { useLogic } from "@/features/core/logic/use-logic";
import { useEffect } from "react";
import { flushSync } from "react-dom";

type UseGridColumnDropdownInputs = Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  "innerViewLogic" | "logic" | "state" | "isGridColumnDropdownOpen"
> &
  Pick<
    ReturnType<typeof getDashboardSearchBarLayout>,
    "shouldShowDashboardViewModeToggle"
  > &
  Pick<ReturnType<typeof getUnifiedSurfaceAndPromoFlags>, "isSurfaceActive">;
export const useGridColumnDropdown = ({
  innerViewLogic,
  logic,
  state,
  isGridColumnDropdownOpen,
  shouldShowDashboardViewModeToggle,
  isSurfaceActive,
}: UseGridColumnDropdownInputs) => {
  const { logic: gridColumnDropdownLogic } = useLogic({
    LogicClass: SearchGridColumnDropdownLogic,
    deps: {
      dropdown: innerViewLogic,
      gridColumnAnchor: innerViewLogic.gridColumnAnchor,
      setIsGridColumnDropdownOpen: innerViewLogic.setIsGridColumnDropdownOpen,
      setViewMode: logic.setViewMode,
    },
    inputs: {
      viewMode: state.viewMode,
      isDropdownAvailable: shouldShowDashboardViewModeToggle,
      isSurfaceActive,
      flushSync,
    },
  });
  const closeGridColumnDropdown = gridColumnDropdownLogic.close;
  // Effect: document "pointermove" listener that closes the open grid column dropdown once the pointer has left it.
  useEffect(() => {
    if (!isSurfaceActive || !isGridColumnDropdownOpen) {
      return;
    }
    const handlePointerMove = (event: PointerEvent) => {
      gridColumnDropdownLogic.handleDocumentPointerMove(event.target);
    };
    document.addEventListener("pointermove", handlePointerMove);
    return () => {
      document.removeEventListener("pointermove", handlePointerMove);
      gridColumnDropdownLogic.clearCloseTimer();
    };
  }, [gridColumnDropdownLogic, isGridColumnDropdownOpen, isSurfaceActive]);
  return { closeGridColumnDropdown, gridColumnDropdownLogic };
};
