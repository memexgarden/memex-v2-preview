import { normalizeErrorMessage } from "../utils/normalize-error-message";
import type { getDashboardSearchBarState } from "./dashboard-search-bar-state";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import { SearchSelectionPrimaryAction } from "./search-selection-controls";
import type {
  DropdownItem,
  getSearchToolbarDropdownOptions,
} from "./search-toolbar-dropdown-options";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import type { useSearchToolbarPopovers } from "./use-search-toolbar-popovers";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import {
  Menu,
  MenuItem,
  MenuPopup,
} from "@/features/core/ui/components/responsive-menu";
import { Badge } from "@/features/core/ui/coss/badge";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  Popover,
  PopoverPopup,
  PopoverTitle,
} from "@/features/core/ui/coss/popover";
import {
  MOBILE_GLASS_BOTTOM_ICON_CLASS,
  MOBILE_GLASS_TOP_ICON_CLASS,
} from "@/features/core/ui/mobile-glass";
import { GlassButton } from "@/features/core/ui/project-registry/overlay-button/glass";
import { ArrowDownUpIcon, CircleAlertIcon } from "@/features/icons/ui";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import { InlineErrorBox } from "@/features/core/ui/components/inline-error-box/index";

type SelectionCountControlProps = Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  "selectionController" | "setMultiSelectActionButtonElement" | "logic"
> &
  Pick<
    ReturnType<typeof getDashboardLayoutFlags>,
    | "isSharedSearchMode"
    | "isMobileSelectionAction"
    | "shouldHideDashboardActionLabels"
  > &
  Pick<ReturnType<typeof useSearchToolbarPopovers>, "isSelectionCountInTopBar">;
export const SelectionCountControl = ({
  selectionController,
  setMultiSelectActionButtonElement,
  logic,
  isSharedSearchMode,
  isMobileSelectionAction,
  shouldHideDashboardActionLabels,
  isSelectionCountInTopBar,
}: SelectionCountControlProps) => {
  return (
    <SearchSelectionPrimaryAction
      selectionController={selectionController}
      isSharedSearchMode={isSharedSearchMode}
      useCompactLabel={
        isSelectionCountInTopBar ||
        isMobileSelectionAction ||
        shouldHideDashboardActionLabels
      }
      isInTopBar={isSelectionCountInTopBar}
      onOpen={(target) => {
        setMultiSelectActionButtonElement(target);
        logic.setMultiSelectActionMenuOpen(true);
      }}
    />
  );
};
type FailedSavesControlProps = Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  | "setFailedUrlInboxPopoverTarget"
  | "state"
  | "logic"
  | "failedUrlInboxPopoverTarget"
> &
  Pick<
    ReturnType<typeof useSearchToolbarPopovers>,
    | "failedUrlInboxEntries"
    | "showsFailedSavesControl"
    | "isInTopBarActions"
    | "failedUrlInboxOverlay"
    | "failedUrlInboxListRef"
    | "hasFailedUrlInboxLoadError"
  >;
export const FailedSavesControl = ({
  setFailedUrlInboxPopoverTarget,
  state,
  logic,
  failedUrlInboxPopoverTarget,
  failedUrlInboxEntries,
  showsFailedSavesControl,
  isInTopBarActions,
  failedUrlInboxOverlay,
  failedUrlInboxListRef,
  hasFailedUrlInboxLoadError,
}: FailedSavesControlProps) => {
  const failedSavesButtonProps = {
    type: "button" as const,
    ref: setFailedUrlInboxPopoverTarget,
    "aria-label":
      failedUrlInboxEntries.length > 0
        ? `Failed saves: ${failedUrlInboxEntries.length}`
        : "Failed saves could not be loaded",
    "aria-expanded": state.isFailedUrlInboxPopoverOpen,
    "data-action-id": "open-failed-url-inbox",
    onClick: () =>
      logic.setIsFailedUrlInboxPopoverOpen(!state.isFailedUrlInboxPopoverOpen),
  };
  return showsFailedSavesControl ? (
    <>
      <LazyTooltip
        placement={isInTopBarActions ? "bottom" : "top"}
        offset={4}
        content={"Failed saves"}
        render={
          isInTopBarActions ? (
            <GlassButton size="top-bar" {...failedSavesButtonProps} />
          ) : (
            <Button variant="ghost" size="icon" {...failedSavesButtonProps} />
          )
        }
      >
        <CircleAlertIcon
          size="16px"
          className={cn(
            "shrink-0",
            isInTopBarActions ? MOBILE_GLASS_TOP_ICON_CLASS : undefined,
          )}
        />
        {failedUrlInboxEntries.length > 0 && (
          <Badge size="sm" className="absolute -top-1 -right-1">
            {failedUrlInboxEntries.length}
          </Badge>
        )}
      </LazyTooltip>
      {state.isFailedUrlInboxPopoverOpen &&
        failedUrlInboxPopoverTarget != null && (
          <Popover {...failedUrlInboxOverlay.rootProps} modal={false}>
            <PopoverPopup
              anchor={failedUrlInboxPopoverTarget}
              {...failedUrlInboxOverlay.positionProps}
              portalProps={failedUrlInboxOverlay.portalProps}
              {...failedUrlInboxOverlay.popupProps}
              {...failedUrlInboxOverlay.focusProps}
              initialFocus={failedUrlInboxListRef}
              className="w-96 max-w-full"
            >
              <PopoverTitle className="mb-3">Failed saves</PopoverTitle>
              {hasFailedUrlInboxLoadError && (
                <div className="mb-3">
                  <InlineErrorBox role={"alert"}>
                    The failed saves could not be loaded. Reload the page to try
                    again.
                  </InlineErrorBox>
                </div>
              )}
              <ul
                ref={failedUrlInboxListRef}
                tabIndex={-1}
                aria-label="Failed saves"
                className="flex flex-col gap-2 outline-none"
              >
                {failedUrlInboxEntries.map((entry) => (
                  <li
                    key={entry.id}
                    className="group relative rounded-lg bg-muted/50 px-2 py-3 hover:bg-accent focus-within:bg-accent"
                  >
                    <div className="text-sm font-medium break-all">
                      {entry.url}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground break-all">
                      {normalizeErrorMessage(entry.failure_message)}
                    </div>
                    <div className="absolute top-2 right-2 rounded-md bg-popover opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
                      <div className="flex gap-1 rounded-md bg-accent">
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() =>
                            void logic.retryFailedUrlInboxEntry({
                              id: entry.id,
                              url: entry.url,
                            })
                          }
                        >
                          Retry
                        </Button>
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() =>
                            void logic.removeFailedUrlInboxEntry(entry.id)
                          }
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </PopoverPopup>
          </Popover>
        )}
    </>
  ) : null;
};
type SortControlProps = Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  | "state"
  | "innerViewLogic"
  | "innerViewState"
  | "setSortDropdownTarget"
  | "sortDropdownTarget"
  | "logic"
> &
  Pick<
    ReturnType<typeof getSearchToolbarDropdownOptions>,
    "searchSortLabel" | "searchSortOptions"
  > &
  Pick<
    ReturnType<typeof useSearchToolbarPopovers>,
    "isInTopBarActions" | "searchOverlay17"
  > &
  Pick<
    ReturnType<typeof getDashboardSearchBarState>,
    "isSortIconOnly" | "isMobileGlassToolbar"
  >;
export const SortControl = ({
  state,
  innerViewLogic,
  innerViewState,
  setSortDropdownTarget,
  sortDropdownTarget,
  logic,
  searchSortLabel,
  searchSortOptions,
  isInTopBarActions,
  searchOverlay17,
  isSortIconOnly,
  isMobileGlassToolbar,
}: SortControlProps) => {
  const sortButtonProps = {
    disabled: state.isSharedSortLocked,
    onClick: () =>
      innerViewLogic.setIsSortDropdownOpen(!innerViewState.isSortDropdownOpen),
    ref: setSortDropdownTarget,
    "aria-label": `Sort by ${searchSortLabel}`,
    "aria-expanded": innerViewState.isSortDropdownOpen,
  };
  return (
    <>
      <LazyTooltip
        placement={isInTopBarActions ? "bottom" : "top"}
        offset={4}
        content={isSortIconOnly ? searchSortLabel : undefined}
        render={
          isMobileGlassToolbar ? (
            <GlassButton
              size={isInTopBarActions ? "top-bar" : "bottom-bar"}
              {...sortButtonProps}
            />
          ) : (
            <Button
              size={isSortIconOnly ? "icon-sm" : "sm"}
              variant="secondary"
              {...sortButtonProps}
            />
          )
        }
      >
        {
          <ArrowDownUpIcon
            size="16px"
            className={cn(
              "shrink-0",
              isInTopBarActions
                ? MOBILE_GLASS_TOP_ICON_CLASS
                : isMobileGlassToolbar
                  ? MOBILE_GLASS_BOTTOM_ICON_CLASS
                  : undefined,
            )}
          />
        }
        {isSortIconOnly ? undefined : searchSortLabel}
      </LazyTooltip>
      {innerViewState.isSortDropdownOpen && sortDropdownTarget != null && (
        <Menu {...searchOverlay17.rootProps} modal={false}>
          <MenuPopup
            anchor={sortDropdownTarget}
            {...searchOverlay17.positionProps}
            portalProps={searchOverlay17.portalProps}
            aria-label="Sort results"
            {...searchOverlay17.popupProps}
            {...searchOverlay17.focusProps}
            {...searchOverlay17.menuPopupProps}
            className="w-40"
          >
            {searchSortOptions
              .map((option) => ({
                id: option.label,
                label: option.label,
                selected: state.sortBy === option.value,
                action: () => {
                  innerViewLogic.setIsSortDropdownOpen(false);
                  if (state.sortBy !== option.value) {
                    void logic.setSortBy(option.value);
                  }
                },
              }))
              .map((item: DropdownItem, index) => (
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
      )}
    </>
  );
};
