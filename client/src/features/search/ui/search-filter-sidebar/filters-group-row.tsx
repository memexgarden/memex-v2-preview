import { Button } from "@/features/core/ui/coss/button";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import { PlusIcon } from "@/features/icons/ui";
import {
  renderClearButton,
  renderClearButtonCopy,
} from "./filter-clear-buttons";
import { FilterGroupRow } from "./filter-fold-rows";
import type { SearchFilterSidebarLogic } from "./search-filter-sidebar-logic";
import type { SearchFilterSidebarContentProps } from "./search-filter-sidebar-types";

/** The Filters row's hover actions: save the current filters into a view, and clear the Filters section's selections. */
const FilterGroupHoverActions = ({
  values,
  actions,
  isPageScope,
  hasViews,
  hasFilterSectionSelections,
}: {
  values: SearchFilterSidebarContentProps["values"];
  actions: SearchFilterSidebarContentProps["actions"];
  isPageScope: boolean;
  hasViews: boolean;
  hasFilterSectionSelections: boolean;
}) => (
  <>
    {!isPageScope &&
    (values.selectedViewId == null || hasFilterSectionSelections) &&
    hasViews &&
    actions.saveAsView ? (
      <LazyTooltip
        render={<span className="inline-flex" />}
        content={"Save the current filters and tag selections into a view"}
      >
        <Button
          onClick={(event) => {
            event.stopPropagation();
            actions.saveAsView?.();
          }}
          variant={"outline"}
          size={"xs"}
        >
          <PlusIcon className="shrink-0" />
          {"Save"}
        </Button>
      </LazyTooltip>
    ) : null}
    {hasFilterSectionSelections
      ? renderClearButton(
          "Clear selected filters",
          actions.clearFilterSectionSelections,
        )
      : null}
  </>
);

/** The top-level Filters row with its save and clear actions. */
export const FiltersGroupRow = ({
  props,
  logic,
  isPageScope,
  hasViews,
  hasFilterSectionSelections,
}: {
  props: SearchFilterSidebarContentProps;
  logic: SearchFilterSidebarLogic;
  isPageScope: boolean;
  hasViews: boolean;
  hasFilterSectionSelections: boolean;
}) => (
  <FilterGroupRow
    filterFolding={props.filterFolding}
    group={"filters"}
    title={"Filters"}
    touchMode={props.touchMode}
    onToggle={(event) =>
      logic.handleGroupTitleClick(event.nativeEvent, "filters")
    }
    idleTrailingContent={
      hasFilterSectionSelections && props.touchMode !== true
        ? renderClearButtonCopy(props.actions.clearFilterSectionSelections)
        : undefined
    }
    hoverActions={
      <FilterGroupHoverActions
        values={props.values}
        actions={props.actions}
        isPageScope={isPageScope}
        hasViews={hasViews}
        hasFilterSectionSelections={hasFilterSectionSelections}
      />
    }
  />
);
