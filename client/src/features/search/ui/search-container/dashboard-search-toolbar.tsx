import type { getDashboardSearchBarLayout } from "./dashboard-search-bar-layout";
import type { getDashboardSearchBarState } from "./dashboard-search-bar-state";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getSearchFilterAndShareFlags } from "./search-filter-and-share-flags";
import type { getSearchToolbarDropdownOptions } from "./search-toolbar-dropdown-options";
import type { useGridColumnDropdown } from "./use-grid-column-dropdown";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import type { useSearchToolbarPopovers } from "./use-search-toolbar-popovers";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import {
  Menu,
  MenuItem,
  MenuPopup,
} from "@/features/core/ui/components/responsive-menu";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { MOBILE_GLASS_BOTTOM_ICON_CLASS } from "@/features/core/ui/mobile-glass";
import { GlassButton } from "@/features/core/ui/project-registry/overlay-button/glass";
import {
  Grid2X2Icon,
  HouseIcon,
  ListFilterIcon,
  MenuIcon,
  XIcon,
} from "@/features/icons/ui";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import { getNativeTitle } from "@/features/core/utils/native-title";
import type { ReactNode } from "react";

type DashboardSearchToolbarProps = { props: SearchComponentInnerProps } & Pick<
  ReturnType<typeof getDashboardLayoutFlags>,
  | "effectiveIsFiltersOpen"
  | "effectiveToggleFilters"
  | "isSingleColumnDashboard"
  | "isDashboard"
> &
  Pick<
    ReturnType<typeof getDashboardSearchBarState>,
    "handleResetSearchFilters" | "isMobileGlassToolbar" | "isSortIconOnly"
  > &
  Pick<ReturnType<typeof useGridColumnDropdown>, "gridColumnDropdownLogic"> &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    | "setGridColumnDropdownTarget"
    | "state"
    | "isGridColumnDropdownOpen"
    | "gridColumnDropdownTarget"
    | "logic"
  > &
  Pick<
    ReturnType<typeof useSearchToolbarPopovers>,
    "isInTopBarActions" | "isSelectionCountInTopBar" | "searchOverlay19"
  > &
  Pick<
    ReturnType<typeof getSearchFilterAndShareFlags>,
    "shouldEnableClearFilters"
  > &
  Pick<
    ReturnType<typeof getDashboardSearchBarLayout>,
    "shouldShowDashboardViewModeToggle"
  > &
  Pick<
    ReturnType<typeof getSearchToolbarDropdownOptions>,
    "gridColumnDropdownItems"
  > & {
    dashboardTopBarSearchControl: ReactNode;
    failedSavesControl: ReactNode;
    selectionCountControl: ReactNode;
    sortControl: ReactNode;
  };
export const DashboardSearchToolbar = ({
  props,
  effectiveIsFiltersOpen,
  effectiveToggleFilters,
  isSingleColumnDashboard,
  isDashboard,
  handleResetSearchFilters,
  isMobileGlassToolbar,
  isSortIconOnly,
  gridColumnDropdownLogic,
  setGridColumnDropdownTarget,
  state,
  isGridColumnDropdownOpen,
  gridColumnDropdownTarget,
  logic,
  isInTopBarActions,
  isSelectionCountInTopBar,
  searchOverlay19,
  shouldEnableClearFilters,
  shouldShowDashboardViewModeToggle,
  gridColumnDropdownItems,
  dashboardTopBarSearchControl,
  failedSavesControl,
  selectionCountControl,
  sortControl,
}: DashboardSearchToolbarProps) => {
  const filtersLabel = effectiveIsFiltersOpen
    ? "Close filters"
    : "Open filters";
  const filtersButtonProps = {
    type: "button" as const,
    "aria-label": filtersLabel,
    "aria-expanded": effectiveIsFiltersOpen,
    "data-search-filters-toggle": "true",
    "data-action-id": "toggle-search-filters",
    title: getNativeTitle(filtersLabel),
    onClick: effectiveToggleFilters,
  };
  const clearFiltersButtonProps = {
    type: "button" as const,
    "aria-label": "Clear filters",
    title: getNativeTitle("Clear Filters"),
    onClick: handleResetSearchFilters,
  };
  const viewModeButtonProps = {
    onMouseEnter: gridColumnDropdownLogic.handleGridModeButtonMouseEnter,
    onMouseLeave: gridColumnDropdownLogic.handleGridModeButtonMouseLeave,
    onClick: gridColumnDropdownLogic.handleGridModeButtonClick,
    ref: setGridColumnDropdownTarget,
    "aria-label": state.viewMode === "grid" ? "Grid" : "List",
    "aria-expanded":
      state.viewMode === "grid" && isGridColumnDropdownOpen ? true : undefined,
  };
  return (
    <div
      className={cn(
        "w-full",
        "min-h-14",
        "box-border",
        "flex",
        "items-center",
        "justify-between",
        "gap-3",
        undefined,
      )}
    >
      <div
        className={cn(
          "flex-1",
          isSingleColumnDashboard ? "w-full" : "w-auto",
          "min-w-0",
          "flex",
          "items-center",
          "gap-2",
          // The full-width fill would push a right group past the bar's padding.
          isMobileGlassToolbar && "flex-1 w-auto",
        )}
      >
        {dashboardTopBarSearchControl}
        {isInTopBarActions ? null : failedSavesControl}
        {!props.hideFilterSidebarControls && !props.hideFilterToggleButton ? (
          <div
            className={cn(
              props.isDashboardToolbarAtBottom ? "-order-1" : "md:-order-1",
            )}
          >
            <LazyTooltip
              placement="top"
              offset={4}
              content={
                effectiveIsFiltersOpen ? "Close filters" : "Open filters"
              }
              render={
                isMobileGlassToolbar ? (
                  <GlassButton size="bottom-bar" {...filtersButtonProps} />
                ) : (
                  <Button
                    variant="secondary"
                    size="icon-sm"
                    {...filtersButtonProps}
                  />
                )
              }
            >
              <ListFilterIcon
                size="16px"
                className={cn(
                  "shrink-0",
                  isMobileGlassToolbar
                    ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                    : undefined,
                )}
              />
            </LazyTooltip>
          </div>
        ) : null}
        {shouldEnableClearFilters && !props.hideFilterSidebarControls ? (
          <div
            className={cn(
              "inline-flex",
              "items-center",
              "h-8",
              "gap-0.5",
              "p-0.5",
              "",
              "",
              "",
              "",
              "",
              "",
              "",
              "",
              undefined,
            )}
          >
            <LazyTooltip
              placement="top"
              offset={4}
              content={"Clear Filters"}
              render={
                isMobileGlassToolbar ? (
                  <GlassButton size="bottom-bar" {...clearFiltersButtonProps} />
                ) : (
                  <Button
                    variant="secondary"
                    size="icon-sm"
                    {...clearFiltersButtonProps}
                  />
                )
              }
            >
              <XIcon
                size="16px"
                className={cn(
                  "shrink-0",
                  isMobileGlassToolbar
                    ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                    : undefined,
                )}
              />
            </LazyTooltip>
          </div>
        ) : null}
        {isSelectionCountInTopBar ? null : selectionCountControl}
      </div>
      <div
        className={cn(
          "flex-none",
          "flex",
          "items-center",
          "gap-1.5",
          // Empty once sort moves to the top bar; hidden so its gap adds no right padding.
          isInTopBarActions && !shouldShowDashboardViewModeToggle && "hidden",
        )}
      >
        {isInTopBarActions ? null : sortControl}
        {shouldShowDashboardViewModeToggle && (
          <LazyTooltip
            placement="top"
            offset={4}
            content={
              isSortIconOnly
                ? state.viewMode === "grid"
                  ? "Grid"
                  : "List"
                : undefined
            }
            render={
              isMobileGlassToolbar ? (
                <GlassButton size="bottom-bar" {...viewModeButtonProps} />
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  {...viewModeButtonProps}
                />
              )
            }
          >
            {state.viewMode === "grid" ? (
              <Grid2X2Icon
                className={cn(
                  "shrink-0",
                  isMobileGlassToolbar
                    ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                    : undefined,
                )}
              />
            ) : (
              <MenuIcon
                className={cn(
                  "shrink-0",
                  isMobileGlassToolbar
                    ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                    : undefined,
                )}
              />
            )}
            {isSortIconOnly
              ? undefined
              : state.viewMode === "grid"
                ? "Grid"
                : "List"}
          </LazyTooltip>
        )}
        {state.viewMode === "grid" &&
          isGridColumnDropdownOpen &&
          gridColumnDropdownTarget != null && (
            <>
              {null}
              <Menu {...searchOverlay19.rootProps} modal={false}>
                <MenuPopup
                  anchor={gridColumnDropdownTarget}
                  {...searchOverlay19.positionProps}
                  portalProps={searchOverlay19.portalProps}
                  aria-label="Grid columns"
                  {...searchOverlay19.popupProps}
                  {...searchOverlay19.focusProps}
                  {...searchOverlay19.menuPopupProps}
                  data-grid-column-dropdown
                  className={"w-32"}
                >
                  {gridColumnDropdownItems.map((item, index) => (
                    <MenuItem
                      aria-current={item.selected ? true : undefined}
                      key={item.id ?? index}
                      closeOnClick={false}
                      disabled={item.disabled}
                      data-testid={item.testId}
                      onClick={item.action}
                    >
                      {item.icon && <SourceIcon icon={item.icon} />}
                      {item.label}
                      {item.endAdornment}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            </>
          )}
        {/* Temporarily hidden while keeping share execution paths intact.
                     <ButtonComponent
                        type="tertiary"
                        size="sm"
                        icon="share"
                        label={
                            shouldCompactDashboardSearchInput
                                ? undefined
                                : 'Share'
                        }
                        ariaLabel="Share"
                        tooltip={
                            shouldCompactDashboardSearchInput
                                ? 'Share'
                                : undefined
                        }
                        disabled={isSharedSearchMode}
                        onClick={() => {
                            if (isSharedSearchMode) {
                                return
                            }
                             logic.openShareModal()
                        }}
                     />
                     */}
        {!isDashboard && (
          <LazyTooltip
            placement="top"
            offset={4}
            content={"Search Dashboard"}
            render={
              <Button
                size={"sm"}
                onClick={logic.openDashboard}
                variant={"secondary"}
                aria-label={"Search Dashboard"}
              />
            }
          >
            {<HouseIcon size="16px" className="shrink-0" />}
          </LazyTooltip>
        )}
      </div>
    </div>
  );
};
