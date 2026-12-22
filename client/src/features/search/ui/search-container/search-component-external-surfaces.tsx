import { FilterSidebarSlot } from "./filter-sidebar-slot";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getSearchFilterSidebarModel } from "./search-filter-sidebar-props";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import type { useSearchToolbarPopovers } from "./use-search-toolbar-popovers";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { MobileBottomSheetPortal } from "@/features/mobile-bottom-sheet/ui/lazy";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

type SearchComponentExternalSurfacesProps = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
  | "shouldRenderUnifiedComposerExternally"
  | "shouldUseDashboardSearchComposerOverlay"
  | "isUnifiedComposerActive"
> &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    "state" | "externalUnifiedComposerMountRef"
  > &
  Pick<
    ReturnType<typeof useSearchToolbarPopovers>,
    "isInTopBarActions" | "isSelectionCountInTopBar"
  > &
  Pick<
    ReturnType<typeof getSearchFilterSidebarModel>,
    | "shouldRenderFilterSidebarExternally"
    | "externalFilterSidebarHost"
    | "shouldRenderFilterSidebarAsMobileBottomSheet"
    | "searchFilterSidebarProps"
  > &
  Pick<ReturnType<typeof getDashboardLayoutFlags>, "effectiveToggleFilters"> & {
    unifiedSearchComposer: ReactNode;
    failedSavesControl: ReactNode;
    sortControl: ReactNode;
    selectionCountControl: ReactNode;
    searchFilterbar: ReactNode;
  };
export const SearchComponentExternalSurfaces = ({
  props,
  shouldRenderUnifiedComposerExternally,
  shouldUseDashboardSearchComposerOverlay,
  isUnifiedComposerActive,
  state,
  externalUnifiedComposerMountRef,
  isInTopBarActions,
  isSelectionCountInTopBar,
  shouldRenderFilterSidebarExternally,
  externalFilterSidebarHost,
  shouldRenderFilterSidebarAsMobileBottomSheet,
  searchFilterSidebarProps,
  effectiveToggleFilters,
  unifiedSearchComposer,
  failedSavesControl,
  sortControl,
  selectionCountControl,
  searchFilterbar,
}: SearchComponentExternalSurfacesProps) => {
  const externalUnifiedComposer =
    shouldRenderUnifiedComposerExternally &&
    state.notesContentViewId == null &&
    unifiedSearchComposer != null
      ? createPortal(
          <div
            ref={externalUnifiedComposerMountRef}
            data-testid={"search-external-unified-composer"}
            className={cn(
              "w-full",
              "box-border",
              "px-2 pt-2",
              shouldUseDashboardSearchComposerOverlay &&
                cn("min-h-26.5", "isolate"),
              isUnifiedComposerActive
                ? cn(
                    shouldUseDashboardSearchComposerOverlay
                      ? cn("absolute", "top-0", "left-0", "right-0", "z-20")
                      : "relative",
                    "visible",
                    "pointer-events-auto",
                  )
                : cn("absolute", "inset-0", "invisible", "pointer-events-none"),
              undefined,
            )}
          >
            {unifiedSearchComposer}
          </div>,
          props.externalUnifiedComposerHost as HTMLElement,
        )
      : null;
  const externalTopBarActions = isInTopBarActions
    ? createPortal(
        <>
          {failedSavesControl}
          {sortControl}
        </>,
        props.externalTopBarActionsHost as HTMLElement,
      )
    : null;
  const externalTopBarLeading = isSelectionCountInTopBar
    ? createPortal(
        selectionCountControl,
        props.externalTopBarLeadingHost as HTMLElement,
      )
    : null;
  const externalFilterSidebar = shouldRenderFilterSidebarExternally
    ? createPortal(searchFilterbar, externalFilterSidebarHost as HTMLElement)
    : null;
  const mobileFilterSidebar =
    shouldRenderFilterSidebarAsMobileBottomSheet &&
    typeof document !== "undefined" ? (
      <MobileBottomSheetPortal
        portalContainer={props.shadowRoot ?? document.body}
        ariaLabel="Search filters"
        contentVariant="content"
        bodyPadding="none"
        panelHeight="90vh"
        panelTestId="dashboard-mobile-filter-sheet"
        onClose={effectiveToggleFilters}
      >
        {/* The drawer panel's scroll area is the only scroll container, so the tag list's virtualizer and its sticky search field follow it. */}
        <FilterSidebarSlot sidebar={searchFilterSidebarProps} layout="mobile" />
      </MobileBottomSheetPortal>
    ) : null;
  return (
    <>
      {externalUnifiedComposer}
      {externalTopBarActions}
      {externalTopBarLeading}
      {externalFilterSidebar}
      {mobileFilterSidebar}
    </>
  );
};
