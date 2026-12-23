import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  InputGroup,
  InputGroupAddon,
} from "@/features/core/ui/coss/input-group";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { Button } from "@/features/core/ui/coss/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/features/core/ui/coss/segmented-control";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { PlusIcon } from "@/features/icons/ui";
import type { TagPickerLogic } from "./tag-picker-logic";
import type { TagPickerLogicState } from "./tag-picker-logic-types";
import type { TagPickerProps } from "./tag-picker-props";
import { TagPickerSearchInput } from "./search-input";

const STICKY_SEARCH_SURFACE_CLASSES = {
  sidebar: "bg-sidebar",
  popover: "bg-popover",
  card: "bg-card",
} as const;

export function TagPickerSearchContainer({
  pickerProps,
  state,
  logic,
  isTouchMode,
  isMobileFullscreen,
  isReadOnly,
  shouldRenderPickerSearch,
  shouldShowListModeToggle,
  shouldShowViewMode,
  shouldShowFavoritesAddControl,
  inlineFavoriteAddMode,
  stopKeyPropagation,
}: {
  pickerProps: TagPickerProps;
  state: TagPickerLogicState;
  logic: TagPickerLogic;
  isTouchMode: boolean;
  isMobileFullscreen: boolean;
  isReadOnly: boolean;
  shouldRenderPickerSearch: boolean;
  shouldShowListModeToggle: boolean;
  shouldShowViewMode: boolean;
  shouldShowFavoritesAddControl: boolean;
  inlineFavoriteAddMode: TagPickerLogicState["favoriteAddMode"];
  stopKeyPropagation: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
}) {
  const { setSearchElement } = logic;
  const mobileEditAction =
    isMobileFullscreen && !isReadOnly && !state.isMobileEditMode ? (
      <Button
        size={"sm"}
        onClick={(event) => {
          event.stopPropagation();
          logic.setMobileEditMode(true);
        }}
        variant={"ghost"}
      >
        {"Edit"}
      </Button>
    ) : isMobileFullscreen && state.isMobileEditMode ? (
      <Button
        size={"sm"}
        onClick={(event) => {
          event.stopPropagation();
          logic.setMobileEditMode(false);
        }}
        variant={"ghost"}
      >
        {"Exit"}
      </Button>
    ) : null;

  return (
    <div
      onDragOver={logic.handleHeaderDragOver}
      onDrop={logic.handleListDrop}
      data-feature-part={"SearchContainer"}
      className={cn(
        "pb-1",
        pickerProps.noPopout && "px-3 pt-3",
        pickerProps.displayContext === "searchFilters"
          ? cn("p-0", "min-w-0", "max-w-full")
          : "",
        // In the sidebar the list scrolls with the sidebar: the search field stays near its top, below the scroll fade (`top-6` is the fade's height), and its padding (not a margin) keeps the rows from showing through the gap below it.
        pickerProps.displayContext === "searchFilters" &&
          (pickerProps.scrollsWithContainer === true
            ? cn(
                "sticky top-6 z-10 pb-1.5",
                STICKY_SEARCH_SURFACE_CLASSES[
                  pickerProps.stickySearchSurface ?? "sidebar"
                ],
              )
            : "mb-1.5"),
        // In a bottom sheet without a header, the search field clears the sheet's drag bar. `py-*` must not sit beside it: a lazy chunk's utility sheet that repeats `py-2` would win over `pt-6`.
        pickerProps.fullscreen &&
          (pickerProps.hideFullscreenHeader ? "px-4 pt-6 pb-2" : "px-4 py-2"),
        pickerProps.hideSearchField === true && "hidden",
        // Without its field (the editor's `#` picker) the container would leave only its padding above the list.
        !shouldRenderPickerSearch && "hidden",
      )}
    >
      {shouldRenderPickerSearch ? (
        <>
          <InputGroup
            data-feature-part={"SearchFieldSlot"}
            className={cn("relative w-full min-w-0", undefined)}
          >
            <TagPickerSearchInput
              placeholder={getSearchPlaceholder({
                searchPlaceholder: pickerProps.searchPlaceholder,
                shouldShowListModeToggle,
                shouldShowViewMode,
                isReadOnly,
                favoriteAddMode: inlineFavoriteAddMode,
              })}
              logic={logic}
              onKeyDown={logic.handleKeyboardEvent}
              onKeyUp={stopKeyPropagation}
              size={isTouchMode ? "default" : "sm"}
              data-feature-part={"TagSearchField"}
              className={cn(
                "w-full min-w-0",
                isTouchMode ? cn("") : "",
                undefined,
              )}
              ref={setSearchElement}
              aria-label={"Search or add tags"}
            />
            {isMobileFullscreen || shouldShowFavoritesAddControl ? (
              <InputGroupAddon
                align="inline-end"
                data-feature-part="SearchFieldAction"
              >
                {shouldShowFavoritesAddControl ? (
                  <LazyTooltip
                    render={<span className="inline-flex" />}
                    content={"Add favourite"}
                  >
                    <Button
                      size={"icon-sm"}
                      onClick={logic.openFavoriteAddMenuFromEvent}
                      variant={"ghost"}
                      aria-label={"Add favourite"}
                    >
                      <PlusIcon className="shrink-0" />
                    </Button>
                  </LazyTooltip>
                ) : null}
                {mobileEditAction}
              </InputGroupAddon>
            ) : null}
          </InputGroup>
          {shouldShowListModeToggle ? (
            <div
              data-feature-part={"PickerModeToggle"}
              className={cn("flex w-full mt-2", undefined)}
            >
              <SegmentedControl
                size="sm"
                aria-label={"Choose tag list"}
                className="w-full"
              >
                {(
                  [
                    {
                      value: "lastUsed",
                      label: "Last Used",
                      ariaLabel: "Show last used tags",
                    },
                    {
                      value: "favourites",
                      label: "Favourites",
                      ariaLabel: "Show favourite tags",
                    },
                  ] as const
                ).map((option) => (
                  <SegmentedControlItem
                    key={option.value}
                    className="flex-1"
                    aria-label={option.ariaLabel}
                    data-checked={
                      option.value === state.listMode ? "" : undefined
                    }
                    onClick={() => logic.selectListMode(option.value)}
                  >
                    {option.label}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function getSearchPlaceholder(params: {
  searchPlaceholder?: string;
  shouldShowListModeToggle: boolean;
  shouldShowViewMode: boolean;
  isReadOnly: boolean;
  favoriteAddMode?: "tag" | "view";
}): string {
  if (params.favoriteAddMode === "tag") {
    return "Search tags";
  }

  if (params.searchPlaceholder) {
    return params.searchPlaceholder;
  }

  if (params.shouldShowListModeToggle) {
    return "Search favourites";
  }

  if (params.shouldShowViewMode) {
    return params.isReadOnly
      ? "Search tags and views..."
      : "Search and add tags or views...";
  }

  return params.isReadOnly ? "Search tags..." : "Search or add tags";
}
