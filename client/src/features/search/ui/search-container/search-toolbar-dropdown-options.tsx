import type { getDashboardSearchBarLayout } from "./dashboard-search-bar-layout";
import { SEARCH_RESULTS_GRID_MIN_COLUMNS } from "./logic";
import { type SearchLogicState } from "./search-logic-types";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import type { useSearchResultsListModel } from "./use-search-results-list-model";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { ChevronDownIcon, ChevronUpIcon } from "@/features/icons/ui";
import type { IconSource } from "@/features/icons/types";
import type { ReactNode } from "react";

export type DropdownItem = {
  id?: string;
  label: ReactNode;
  action: () => void;
  icon?: IconSource;
  endAdornment?: ReactNode;
  disabled?: boolean;
  selected?: boolean;
  testId?: string;
};
type GetSearchToolbarDropdownOptionsInputs = Pick<
  ReturnType<typeof getDashboardSearchBarLayout>,
  "displayedGridColumnCount"
> &
  Pick<ReturnType<typeof useSearchComponentInnerCore>, "logic" | "state"> &
  Pick<ReturnType<typeof useSearchResultsListModel>, "autoGridLayout"> &
  Pick<
    ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
    "hasActiveSearchQuery"
  >;
export const getSearchToolbarDropdownOptions = ({
  displayedGridColumnCount,
  logic,
  state,
  autoGridLayout,
  hasActiveSearchQuery,
}: GetSearchToolbarDropdownOptionsInputs) => {
  "use memo";
  const gridColumnDropdownItems: DropdownItem[] = [
    {
      id: "grid-column-switcher",
      label: (
        <div
          role="presentation"
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          className={cn(
            "w-full",
            "h-7",
            "box-border",
            "inline-flex",
            "items-center",
            "justify-between",
            "gap-2",
            "overflow-hidden",
            "text-muted-foreground",
            undefined,
          )}
        >
          <Button
            variant={"ghost"}
            size={"sm"}
            aria-label={"Decrease grid columns"}
            aria-disabled={
              displayedGridColumnCount <= SEARCH_RESULTS_GRID_MIN_COLUMNS
            }
            disabled={
              displayedGridColumnCount <= SEARCH_RESULTS_GRID_MIN_COLUMNS
            }
            onClick={() => {
              if (displayedGridColumnCount <= SEARCH_RESULTS_GRID_MIN_COLUMNS) {
                return;
              }
              logic.setGridMaxColumnCount(displayedGridColumnCount - 1);
            }}
            className={cn("w-8", "h-full", "min-w-0", undefined)}
          >
            <ChevronDownIcon size="14px" className="shrink-0" />
          </Button>
          <span className={cn("min-w-6", "text-center", undefined)}>
            {displayedGridColumnCount}
          </span>
          <Button
            variant={"ghost"}
            size={"sm"}
            aria-label={"Increase grid columns"}
            aria-disabled={
              displayedGridColumnCount >= autoGridLayout.columnCount
            }
            disabled={displayedGridColumnCount >= autoGridLayout.columnCount}
            onClick={() => {
              if (displayedGridColumnCount >= autoGridLayout.columnCount) {
                return;
              }
              logic.setGridMaxColumnCount(
                Math.min(
                  displayedGridColumnCount + 1,
                  autoGridLayout.columnCount,
                ),
              );
            }}
            className={cn("w-8", "h-full", "min-w-0", undefined)}
          >
            <ChevronUpIcon size="14px" className="shrink-0" />
          </Button>
        </div>
      ),
      action: () => undefined,
    },
  ];
  const searchSortLabel =
    state.sortBy === "date-desc"
      ? "Newest"
      : state.sortBy === "date-asc"
        ? "Oldest"
        : "Best";
  const isNewestSort = state.sortBy === "date-desc";
  const searchSortOptions: Array<{
    label: string;
    value: SearchLogicState["sortBy"];
  }> = [
    ...(hasActiveSearchQuery ? [{ label: "Best", value: undefined }] : []),
    {
      label: "Newest",
      value: "date-desc",
    },
    {
      label: "Oldest",
      value: "date-asc",
    },
  ];
  return { searchSortLabel, searchSortOptions, gridColumnDropdownItems };
};
