import type { getDashboardSearchBarLayout } from "./dashboard-search-bar-layout";
import type { getDashboardSearchBarState } from "./dashboard-search-bar-state";
import type { SearchComponentInnerProps } from "./search-component-props";
import { DashboardSearchDraftInput } from "./search-composer-input";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { getSearchFilterAndShareFlags } from "./search-filter-and-share-flags";
import { SearchModeToggle } from "./search-mode-toggle";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { GroupSeparator } from "@/features/core/ui/coss/group";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { GlassGroup } from "@/features/core/ui/project-registry/overlay-button/glass";
import { DashboardImportProgressButton } from "@/features/dashboard/ui/import-progress-button";

type DashboardTopBarSearchControlProps = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof getDashboardSearchBarState>,
  | "handleDashboardMobileSearchFrameBlur"
  | "isSearchBarImportRunning"
  | "isCollapsedMobileSearchFrame"
  | "isDashboardMobileSearchOpenLayout"
  | "searchBarImportProgress"
  | "isMobileGlassToolbar"
  | "handleDashboardTopBarSearchInputFocus"
  | "handleDashboardTopBarSearchInputKeyDown"
> &
  Pick<
    ReturnType<typeof getDashboardLayoutFlags>,
    "isSingleColumnDashboard" | "searchPlaceholder" | "isMobilePhoneDashboard"
  > &
  Pick<
    ReturnType<typeof getDashboardSearchBarLayout>,
    "isDashboardMobileSearchCollapsed" | "shouldCompactDashboardSearchInput"
  > &
  Pick<
    ReturnType<typeof useSearchComponentInnerCore>,
    | "dashboardTopBarInputRef"
    | "state"
    | "logic"
    | "searchModeDropdownTarget"
    | "isSearchModeDropdownOpen"
    | "setSearchModeDropdownTarget"
    | "setIsSearchModeDropdownOpen"
    | "searchModeDropdownSurfaceRef"
    | "externalAgentLaunchProvider"
  > &
  Pick<
    ReturnType<typeof getSearchFilterAndShareFlags>,
    "canSearchCurrentPage" | "isPageScopeSelected"
  >;
export const DashboardTopBarSearchControl = ({
  props,
  handleDashboardMobileSearchFrameBlur,
  isSearchBarImportRunning,
  isCollapsedMobileSearchFrame,
  isDashboardMobileSearchOpenLayout,
  searchBarImportProgress,
  isMobileGlassToolbar,
  handleDashboardTopBarSearchInputFocus,
  handleDashboardTopBarSearchInputKeyDown,
  isSingleColumnDashboard,
  searchPlaceholder,
  isMobilePhoneDashboard,
  isDashboardMobileSearchCollapsed,
  shouldCompactDashboardSearchInput,
  dashboardTopBarInputRef,
  state,
  logic,
  searchModeDropdownTarget,
  isSearchModeDropdownOpen,
  setSearchModeDropdownTarget,
  setIsSearchModeDropdownOpen,
  searchModeDropdownSurfaceRef,
  externalAgentLaunchProvider,
  canSearchCurrentPage,
  isPageScopeSelected,
}: DashboardTopBarSearchControlProps) => {
  return (
    <div
      data-search-input-frame="true"
      data-testid={"dashboard-search-input-frame"}
      onBlur={handleDashboardMobileSearchFrameBlur}
      className={cn(
        "relative",
        "box-border",
        isSearchBarImportRunning ? "pl-8" : "pl-0",
        isCollapsedMobileSearchFrame
          ? cn("flex-none", "w-14.5", "max-w-14.5", "min-w-14.5")
          : isDashboardMobileSearchOpenLayout ||
              (isSingleColumnDashboard && !isDashboardMobileSearchCollapsed)
            ? cn("flex-auto", "w-auto", "max-w-none", "min-w-0")
            : shouldCompactDashboardSearchInput ||
                isDashboardMobileSearchCollapsed
              ? cn("flex-none", "w-60", "max-w-60", "min-w-45")
              : cn("flex-none", "w-100", "max-w-100", "min-w-45"),
        undefined,
      )}
    >
      <div
        aria-hidden={!isSearchBarImportRunning}
        className={cn(
          "absolute",
          "top-1",
          "left-0",
          "w-8",
          "h-8",
          isSearchBarImportRunning
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none",
          undefined,
        )}
      >
        {isSearchBarImportRunning ? (
          <DashboardImportProgressButton
            progress={searchBarImportProgress}
            ariaLabel="Importing URL"
            showPrimaryChrome
          />
        ) : null}
      </div>
      <GlassGroup
        aria-label="Search"
        variant={isMobileGlassToolbar ? "search" : "plain"}
        className={cn("w-full min-w-0", isSearchBarImportRunning && "ms-2")}
      >
        <DashboardSearchDraftInput
          unstyled={isMobileGlassToolbar}
          ref={dashboardTopBarInputRef}
          value={state.draftQuery}
          placeholder={
            isDashboardMobileSearchCollapsed ? "" : searchPlaceholder
          }
          disabled={state.isSharedQueryLocked}
          readOnly={isDashboardMobileSearchCollapsed}
          onMouseDown={logic.clearFocusedResultSelection}
          onFocus={handleDashboardTopBarSearchInputFocus}
          onClick={
            isDashboardMobileSearchCollapsed
              ? logic.openDashboardMobileSearch
              : undefined
          }
          onKeyDown={handleDashboardTopBarSearchInputKeyDown}
          onDraftQueryChange={logic.clearFocusedResultSelection}
          onDraftQueryCommit={logic.setDraftQuery}
        />
        {!isDashboardMobileSearchCollapsed && (
          <>
            {!isMobileGlassToolbar && <GroupSeparator />}
            <SearchModeToggle
              inline
              glassTrigger={isMobileGlassToolbar}
              sheetPortalContainer={
                isMobileGlassToolbar
                  ? (props.shadowRoot ?? document.body)
                  : undefined
              }
              mode={state.searchMode}
              canSearchCurrentPage={canSearchCurrentPage}
              isPageScopeSelected={isPageScopeSelected}
              onSelectPageScope={() =>
                void logic.selectDashboardContentScope("page")
              }
              disabled={state.isSharedQueryLocked}
              iconOnly={
                shouldCompactDashboardSearchInput || isMobilePhoneDashboard
              }
              dropdown
              dropdownTarget={searchModeDropdownTarget}
              isDropdownOpen={isSearchModeDropdownOpen}
              onDropdownTargetChange={setSearchModeDropdownTarget}
              onDropdownOpenChange={setIsSearchModeDropdownOpen}
              onDropdownSurfaceElementChange={(element) => {
                searchModeDropdownSurfaceRef.current = element;
              }}
              onModeChange={logic.setSearchMode}
              onAskSelected={
                (isMobilePhoneDashboard ||
                  props.isDashboardToolbarAtBottom === true) &&
                props.onOpenAsk != null
                  ? () => props.onOpenAsk?.(state.draftQuery)
                  : logic.openConfiguredExternalAgentChat
              }
              askInCurrentChat={logic.shouldAskInCurrentChat(
                state.hasComposerHostConnection,
                externalAgentLaunchProvider,
              )}
            />
          </>
        )}
      </GlassGroup>
    </div>
  );
};
