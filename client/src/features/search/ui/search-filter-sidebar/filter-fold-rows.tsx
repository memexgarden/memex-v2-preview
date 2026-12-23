import type { ReactNode, SyntheticEvent } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button } from "@/features/core/ui/coss/button";
import { ResourceRow } from "@/features/core/ui/components/resource-row";
import { RetainedFoldPanel } from "@/features/core/ui/registry/fold/retained-fold-panel";
import {
  TreeGroup,
  TreeItemExpander,
} from "@/features/core/ui/project-registry/tree/tree";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ListFilterIcon,
} from "@/features/icons/ui";
import type {
  FilterSidebarGroupKey,
  FilterSectionKey,
} from "../search-container/filter-sidebar-model";
import type { SearchFilterFoldingStore } from "./search-filter-sidebar-types";

const FilterTreeRow = (props: {
  depth: number;
  expanded: boolean;
  title: string;
  trailingContent?: ReactNode;
  hoverActions?: ReactNode;
  touchMode?: boolean;
  sectionId?: string;
  onToggle: (event: SyntheticEvent) => void;
}) => {
  return (
    <ResourceRow
      itemType="folder"
      title={props.title}
      role="treeitem"
      // Keep the tree level for screen readers without adding an indent column.
      className="select-none"
      inset
      sectionHeader
      depth={0}
      aria-level={props.depth + 1}
      tabIndex={0}
      aria-expanded={props.expanded}
      // The ghost Button's `data-pressed` look is its hover background: an unfolded section keeps it.
      data-pressed={props.expanded ? "" : undefined}
      data-section-id={props.sectionId}
      touchMode={props.touchMode === true}
      leadingControl={
        <TreeItemExpander
          expanded={props.expanded}
          label={`folder "${props.title}"`}
          onToggle={props.onToggle}
        />
      }
      trailingContent={props.trailingContent}
      hoverActions={props.hoverActions}
      onClick={props.onToggle}
    />
  );
};
const FilterGroupToggleIcon = (props: {
  filterFolding: SearchFilterFoldingStore;
  group: FilterSidebarGroupKey;
}) => {
  const filterFoldingState = useLogicState(props.filterFolding);
  const isCollapsed = filterFoldingState.collapsedGroups[props.group];
  return isCollapsed ? <ChevronRightIcon /> : <ChevronDownIcon />;
};
/** The top-level Filters row: the same `ResourceRow` wiring as the Library and Views rows (`content-scope`, active, toggle in the leading control). */
export const FilterGroupRow = (props: {
  filterFolding: SearchFilterFoldingStore;
  group: FilterSidebarGroupKey;
  title: string;
  hoverActions?: ReactNode;
  /** Shown while the row is not hovered or focused, in place of the hover actions. */
  idleTrailingContent?: ReactNode;
  touchMode?: boolean;
  onToggle: (event: SyntheticEvent) => void;
}) => {
  const filterFoldingState = useLogicState(props.filterFolding);
  return (
    <ResourceRow
      itemType="content-scope"
      size="xl"
      title={props.title}
      className="select-none"
      role="treeitem"
      depth={0}
      tabIndex={0}
      aria-expanded={!filterFoldingState.collapsedGroups[props.group]}
      touchMode={props.touchMode === true}
      data-library-source-row={props.group}
      data-library-source-has-leading-alternative="true"
      leadingControl={
        <span
          className={cn(
            "relative flex size-7 shrink-0 items-center justify-center sm:size-6",
            undefined,
          )}
        >
          <span
            aria-hidden={"true"}
            className={cn(
              "pointer-events-none absolute inset-0 inline-flex items-center justify-center pointer-fine:group-hover:invisible [[data-library-source-has-leading-alternative=true][data-resource-row-touch-actions-visible=true]_&]:invisible",
              undefined,
            )}
          >
            <ListFilterIcon className="shrink-0" />
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            type={"button"}
            aria-label={`Toggle ${props.title}`}
            title={`Toggle ${props.title}`}
            onClick={(event) => {
              event.stopPropagation();
              props.onToggle(event);
            }}
            className={cn(
              "relative z-1 invisible pointer-events-none pointer-fine:group-hover:visible pointer-fine:group-hover:pointer-events-auto [[data-library-source-row][data-resource-row-touch-actions-visible=true]_&]:visible [[data-library-source-row][data-resource-row-touch-actions-visible=true]_&]:pointer-events-auto",
              undefined,
            )}
          >
            <FilterGroupToggleIcon
              filterFolding={props.filterFolding}
              group={props.group}
            />
          </Button>
        </span>
      }
      hoverActions={props.hoverActions}
      trailingContent={props.idleTrailingContent}
      hideTrailingOnHover={props.idleTrailingContent != null}
      onClick={props.onToggle}
    />
  );
};
export const FilterSectionRow = (props: {
  filterFolding: SearchFilterFoldingStore;
  section: FilterSectionKey;
  title: string;
  trailingContent?: ReactNode;
  hoverActions?: ReactNode;
  touchMode?: boolean;
  onToggle: (event: SyntheticEvent) => void;
}) => {
  const filterFoldingState = useLogicState(props.filterFolding);
  return (
    <FilterTreeRow
      depth={1}
      expanded={!filterFoldingState.collapsedSections[props.section]}
      title={props.title}
      trailingContent={props.trailingContent}
      hoverActions={props.hoverActions}
      touchMode={props.touchMode}
      sectionId={props.section}
      onToggle={props.onToggle}
    />
  );
};
export const FilterSectionBody = (props: {
  filterFolding: SearchFilterFoldingStore;
  section: FilterSectionKey;
  children: ReactNode;
}) => {
  const filterFoldingState = useLogicState(props.filterFolding);
  return (
    <RetainedFoldPanel
      className="mb-2"
      open={!filterFoldingState.collapsedSections[props.section]}
    >
      <div className="px-3 pt-2 pb-6">
        <TreeGroup>{props.children}</TreeGroup>
      </div>
    </RetainedFoldPanel>
  );
};
export const FilterGroupContent = (props: {
  filterFolding: SearchFilterFoldingStore;
  group: FilterSidebarGroupKey;
  children: ReactNode;
}) => {
  const filterFoldingState = useLogicState(props.filterFolding);
  return (
    <RetainedFoldPanel open={!filterFoldingState.collapsedGroups[props.group]}>
      <TreeGroup>{props.children}</TreeGroup>
    </RetainedFoldPanel>
  );
};
export const FilterSectionPanel = (props: {
  filterFolding: SearchFilterFoldingStore;
  section: FilterSectionKey;
  children: ReactNode;
}) => {
  const filterFoldingState = useLogicState(props.filterFolding);
  return (
    <RetainedFoldPanel
      open={!filterFoldingState.collapsedSections[props.section]}
    >
      {props.children}
    </RetainedFoldPanel>
  );
};
export const FilterSectionToggleIcon = (props: {
  filterFolding: SearchFilterFoldingStore;
  section: FilterSectionKey;
}) => {
  const filterFoldingState = useLogicState(props.filterFolding);
  const isCollapsed = filterFoldingState.collapsedSections[props.section];
  return isCollapsed ? <ChevronRightIcon /> : <ChevronDownIcon />;
};
