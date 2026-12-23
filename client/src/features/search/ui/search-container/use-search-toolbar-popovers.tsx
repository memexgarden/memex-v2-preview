import type { getDashboardSearchBarState } from "./dashboard-search-bar-state";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useGridColumnDropdown } from "./use-grid-column-dropdown";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { useOverlay } from "@/features/core/ui/components/overlay";
import { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import { useRef } from "react";

type UseSearchToolbarPopoversInputs = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  | "state"
  | "failedUrlInboxPopoverTarget"
  | "logic"
  | "innerViewState"
  | "sortDropdownTarget"
  | "innerViewLogic"
  | "isGridColumnDropdownOpen"
  | "gridColumnDropdownTarget"
> &
  Pick<ReturnType<typeof getDashboardSearchBarState>, "isMobileGlassToolbar"> &
  Pick<ReturnType<typeof getDashboardLayoutFlags>, "isDashboard"> &
  Pick<ReturnType<typeof getUnifiedSurfaceAndPromoFlags>, "showUnifiedFooter"> &
  Pick<ReturnType<typeof useGridColumnDropdown>, "closeGridColumnDropdown">;
export const useSearchToolbarPopovers = ({
  props,
  state,
  failedUrlInboxPopoverTarget,
  logic,
  innerViewState,
  sortDropdownTarget,
  innerViewLogic,
  isGridColumnDropdownOpen,
  gridColumnDropdownTarget,
  isMobileGlassToolbar,
  isDashboard,
  showUnifiedFooter,
  closeGridColumnDropdown,
}: UseSearchToolbarPopoversInputs) => {
  const failedUrlInboxEntries = state.failedUrlInboxEntries.filter(
    (entry) => !state.deletingFailedUrlInboxEntryIds.includes(entry.id),
  );
  const hasFailedUrlInboxLoadError = state.failedUrlInboxLoadState === "error";
  const showsFailedSavesControl =
    failedUrlInboxEntries.length > 0 || hasFailedUrlInboxLoadError;
  const failedUrlInboxListRef = useRef<HTMLUListElement>(null);
  const isInTopBarActions =
    isMobileGlassToolbar && props.externalTopBarActionsHost != null;
  const isSelectionCountInTopBar =
    isMobileGlassToolbar && props.externalTopBarLeadingHost != null;
  const failedUrlInboxOverlay = useOverlay({
    kind: "popover",
    isOpen:
      state.isFailedUrlInboxPopoverOpen &&
      failedUrlInboxPopoverTarget != null &&
      showsFailedSavesControl,
    onClose: () => logic.setIsFailedUrlInboxPopoverOpen(false),
    targetRef: failedUrlInboxPopoverTarget,
    placement: isInTopBarActions
      ? "bottom-end"
      : props.isDashboardToolbarAtBottom
        ? "top-start"
        : "bottom-start",
    offset: 8,
    overlayId: "search-failed-url-inbox-entries",
  });
  const searchOverlay17 = useResponsiveOverlay({
    kind: "menu",
    isOpen: !!(
      (isDashboard || props.displayContext === "sidebar") &&
      showUnifiedFooter &&
      innerViewState.isSortDropdownOpen &&
      sortDropdownTarget != null
    ),
    onClose: () => innerViewLogic.setIsSortDropdownOpen(false),
    targetRef: sortDropdownTarget,
    placement: isInTopBarActions
      ? "bottom-end"
      : props.isDashboardToolbarAtBottom
        ? "top-end"
        : "bottom-end",
    offset: 10,
    portalContainer: undefined,
  });
  const searchOverlay19 = useResponsiveOverlay({
    kind: "menu",
    isOpen: !!(
      (isDashboard || props.displayContext === "sidebar") &&
      showUnifiedFooter &&
      state.viewMode === "grid" &&
      isGridColumnDropdownOpen &&
      gridColumnDropdownTarget != null
    ),
    onClose: closeGridColumnDropdown,
    targetRef: gridColumnDropdownTarget,
    placement: props.isDashboardToolbarAtBottom ? "top-end" : "bottom-end",
    offset: 3,
    portalContainer: undefined,
  });
  return {
    isSelectionCountInTopBar,
    failedUrlInboxEntries,
    showsFailedSavesControl,
    isInTopBarActions,
    failedUrlInboxOverlay,
    failedUrlInboxListRef,
    hasFailedUrlInboxLoadError,
    searchOverlay17,
    searchOverlay19,
  };
};
