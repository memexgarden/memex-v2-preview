import {
  useLayoutEffect,
  useRef,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
} from "@tanstack/react-virtual";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/features/core/ui/coss/input-group";
import { Empty } from "@/features/core/ui/coss/empty";
import { Tree } from "@/features/core/ui/project-registry/tree/tree";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { ResourceRowMenuAction } from "@/features/core/ui/components/resource-row";
import { useUIContext } from "@/ui-scripts/context-provider";
import { useLogic } from "@/features/core/logic/use-logic";
import type { ExtDependencies } from "@/types";
import { ResourcePickerListLogic } from "./resource-picker-list-logic";
import type { ResourcePickerRowIdentity } from "./row-identity";
import type { ResourcePickerRowListProps } from "./row-list-props";
import type { ResourcePickerRow, ResourcePickerVariant } from "../types";
export type { ResourcePickerRow, ResourcePickerRowType } from "../types";
import {
  measureShownRow,
  observeScrollElementOffset,
  observeScrollElementRect,
} from "./virtual-scroll-observers";
import { renderRow } from "./resource-picker-row";
import { SearchIcon } from "@/features/icons";

const RESOURCE_PICKER_ROW_ESTIMATE_PX = 40;
const RESOURCE_PICKER_VIRTUAL_OVERSCAN = 8;

export type ResourcePickerMode =
  "filter" | "favorite-add" | "content-add" | "readonly";
export interface ResourcePickerSwitcherConfig {
  content: ReactNode;
}
export interface ResourcePickerListProps {
  rows: ResourcePickerRow[];
  /**
   * Completes a row (menu actions, row content) just before it renders, so
   * a long list builds them only for the rows on screen. `rows` then holds
   * what keys, places, filters and pins a row.
   */
  resolveRow?: (row: ResourcePickerRow) => ResourcePickerRow;
  mode: ResourcePickerMode;
  ariaLabel?: string;
  showSearch?: boolean;
  searchPlaceholder?: string;
  searchAction?: ReactNode;
  autoFocusSearch?: boolean;
  query?: string;
  onQueryChange?: (query: string) => void;
  filterRows?: boolean;
  visibleRowLimit?: number;
  rowsHidden?: boolean;
  variant?: ResourcePickerVariant;
  /** Every row keeps a 16 px icon slot, so titles start in one line. Set it for a list whose rows have icons. A view's emoji then moves into the slot. */
  reserveIconSlot?: boolean;
  touchMode?: boolean;
  emptyMessage?: string;
  emptyContent?: ReactNode;
  emptyStateVariant?: "default" | "centered";
  imageResolverBgModules?: ExtDependencies["bgModules"];
  internalReorderEnabled?: boolean;
  folderMemberDragEnabled?: boolean;
  searchResultDropEnabled?: boolean;
  folderMemberDropEnabled?: boolean;
  switcher?: ResourcePickerSwitcherConfig;
  onSelectRow?: (
    row: ResourcePickerRow,
    event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>,
  ) => void | Promise<void>;
  onToggleRowExpansion?: (row: ResourcePickerRow) => void;
  onMenuAction?: (
    row: ResourcePickerRow,
    action: ResourceRowMenuAction,
  ) => void;
  onMenuOpen?: (row: ResourcePickerRow, target: HTMLElement) => void;
  /** Row whose caller-owned menu (`onMenuOpen`) is open. */
  openMenuRowId?: string;
  onAddFolderChild?: (row: ResourcePickerRow, target: HTMLElement) => void;
  onReorderHandlePointerDown?: (
    row: ResourcePickerRow,
    event: PointerEvent<HTMLButtonElement>,
  ) => void;
  onRowMouseEnter?: (row: ResourcePickerRow) => void;
  onRowMouseLeave?: (row: ResourcePickerRow) => void;
  onRowDragStart?: (row: ResourcePickerRow, event: DragEvent) => void;
  onRowDragOver?: (row: ResourcePickerRow, event: DragEvent) => void;
  onRowDragLeave?: (row: ResourcePickerRow, event: DragEvent) => void;
  onRowDrop?: (row: ResourcePickerRow, event: DragEvent) => void;
  onRowDragEnd?: (row: ResourcePickerRow, event: DragEvent) => void;
}
export function ResourcePickerList(props: ResourcePickerListProps) {
  const { bgModules } = useUIContext();
  const { logic, state } = useLogic({
    LogicClass: ResourcePickerListLogic,
    deps: {
      storage: {},
      services: {},
      api: {},
      errorHandling: bgModules.errorHandling,
    },
    inputs: props,
  });
  const rowsRef = useRef<HTMLDivElement>(null);
  const rowsHidden = props.rowsHidden === true;
  // Effect: hands the rows element to the Logic's scroll and resize observers while the rows are shown.
  useLayoutEffect(() => {
    logic.setRowsElement(rowsHidden ? null : rowsRef.current);
    return () => logic.setRowsElement(null);
  }, [logic, rowsHidden]);
  // Effect: measures the rows' offset in the scroll container after every commit, before paint, for the virtualizer.
  useLayoutEffect(() => {
    logic.measureScrollMargin();
  });
  const query = props.query ?? state.query;
  const visibleRows = getVisibleRows(props.rows, query, props);
  const { selectRow, runMenuAction, openMenu, addFolderChild } = logic;
  const { startReorder, enterRow, leaveRow, dragStartRow } = logic;
  const { dragOverRow, dragLeaveRow, dropOnRow, dragEndRow } = logic;
  // Values and forwarding callbacks: one object while only callbacks change.
  const rowListProps: ResourcePickerRowListProps = {
    mode: props.mode,
    variant: props.variant,
    reserveIconSlot: props.reserveIconSlot,
    openMenuRowId: props.openMenuRowId,
    touchMode: props.touchMode,
    imageResolverBgModules: props.imageResolverBgModules,
    internalReorderEnabled: props.internalReorderEnabled,
    folderMemberDragEnabled: props.folderMemberDragEnabled,
    searchResultDropEnabled: props.searchResultDropEnabled,
    folderMemberDropEnabled: props.folderMemberDropEnabled,
    onSelectRow: props.onSelectRow != null ? selectRow : undefined,
    onMenuAction: props.onMenuAction != null ? runMenuAction : undefined,
    onMenuOpen: props.onMenuOpen != null ? openMenu : undefined,
    onAddFolderChild:
      props.onAddFolderChild != null ? addFolderChild : undefined,
    onReorderHandlePointerDown:
      props.onReorderHandlePointerDown != null ? startReorder : undefined,
    onRowMouseEnter: props.onRowMouseEnter != null ? enterRow : undefined,
    onRowMouseLeave: props.onRowMouseLeave != null ? leaveRow : undefined,
    onRowDragStart: props.onRowDragStart != null ? dragStartRow : undefined,
    onRowDragOver: props.onRowDragOver != null ? dragOverRow : undefined,
    onRowDragLeave: props.onRowDragLeave != null ? dragLeaveRow : undefined,
    onRowDrop: props.onRowDrop != null ? dropOnRow : undefined,
    onRowDragEnd: props.onRowDragEnd != null ? dragEndRow : undefined,
  };
  return (
    <div
      data-feature-part="ResourcePickerRoot"
      {...{}}
      className={cn("flex flex-col gap-2 min-w-0", undefined)}
    >
      {props.switcher ? (
        <div
          data-feature-part="ResourcePickerSwitcher"
          {...{}}
          className={cn("min-w-0", undefined)}
        >
          {props.switcher.content}
        </div>
      ) : null}
      {props.showSearch ? (
        <div
          data-feature-part="SearchFieldSlot"
          {...{}}
          className={cn("relative w-full min-w-0", undefined)}
        >
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon size="16px" className="shrink-0" />
            </InputGroupAddon>
            <InputGroupInput
              data-feature-part="ResourcePickerSearchField"
              {...{
                value: query,
                placeholder: props.searchPlaceholder ?? "Search",
                onChange: (event: ChangeEvent<HTMLInputElement>) =>
                  logic.setQuery(event.target.value),
                size: "sm",
                autoFocus: props.autoFocusSearch,
              }}
              className="w-full min-w-0"
            />
            {props.searchAction != null ? (
              <InputGroupAddon
                align="inline-end"
                data-feature-part="SearchFieldAction"
              >
                {props.searchAction}
              </InputGroupAddon>
            ) : null}
          </InputGroup>
        </div>
      ) : null}
      {props.rowsHidden === true ? null : (
        <Tree
          data-feature-part="ResourcePickerRows"
          ref={rowsRef}
          aria-label={props.ariaLabel}
        >
          {visibleRows.length === 0 ? null : state.scrollElement == null ? (
            <div
              aria-hidden="true"
              style={{
                height: visibleRows.length * RESOURCE_PICKER_ROW_ESTIMATE_PX,
              }}
            />
          ) : (
            <ResourcePickerVirtualRows
              scrollElement={state.scrollElement}
              rows={visibleRows}
              scrollMargin={state.scrollMargin}
              listProps={rowListProps}
              resolveRow={props.resolveRow}
              rowIdentity={logic.rowIdentity}
              logic={logic}
              expandedRowIds={state.expandedRowIds}
            />
          )}
          {visibleRows.length === 0 ? (
            <Empty
              data-feature-part="ResourcePickerEmptyText"
              {...{
                size: "compact",
              }}
              className={cn(undefined)}
              style={{
                alignItems: (({ partVariant }) =>
                  (props.emptyStateVariant ?? "default") === "centered"
                    ? "center"
                    : "flex-start")({
                  partVariant: props.emptyStateVariant ?? "default",
                  size: "compact",
                }),
                textAlign: (({ partVariant }) =>
                  (props.emptyStateVariant ?? "default") === "centered"
                    ? "center"
                    : "left")({
                  partVariant: props.emptyStateVariant ?? "default",
                  size: "compact",
                }),
              }}
            >
              {props.emptyContent ?? props.emptyMessage ?? "No items found"}
            </Empty>
          ) : null}
        </Tree>
      )}
    </div>
  );
}
/** Whether the list shows a row for a search text, when it filters its rows. */
export function rowMatchesQuery(
  row: ResourcePickerRow,
  query: string,
): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return true;
  }
  return [
    row.title,
    row.subtitle,
    row.searchText,
    row.view?.description,
    ...(row.viewTagRows ?? []).map((tagRow) => tagRow.title),
  ]
    .filter((value): value is string => typeof value === "string")
    .some((value) => value.toLowerCase().includes(normalizedQuery));
}
function getVisibleRows(
  rows: ResourcePickerRow[],
  query: string,
  props: ResourcePickerListProps,
): ResourcePickerRow[] {
  if (props.filterRows === false) {
    return rows;
  }
  const filteredRows = rows.filter((row) => rowMatchesQuery(row, query));
  if (!query.trim() && props.visibleRowLimit != null) {
    const pinnedRows = filteredRows.filter((row) => row.pinned === true);
    const limitedRows = filteredRows
      .filter((row) => row.pinned !== true)
      .slice(0, props.visibleRowLimit);
    return [...pinnedRows, ...limitedRows];
  }
  return filteredRows;
}
// Owns the virtualizer, which React Compiler does not compile ("incompatible
// library"). Keep it to computing virtual items; rows render in the compiled
// ResourcePickerVirtualRow.
function ResourcePickerVirtualRows(props: {
  scrollElement: Element;
  rows: ResourcePickerRow[];
  scrollMargin: number;
  listProps: ResourcePickerRowListProps;
  resolveRow: ResourcePickerListProps["resolveRow"];
  rowIdentity: ResourcePickerRowIdentity;
  logic: ResourcePickerListLogic;
  expandedRowIds: Record<string, boolean>;
}) {
  const { rows, scrollElement, scrollMargin } = props;
  // oxlint-disable-next-line react/incompatible-library -- @tanstack/react-virtual's useVirtualizer is isolated in this thin wrapper; rows render in compiled ResourcePickerVirtualRow.
  const virtualizer = useVirtualizer<Element, HTMLDivElement>({
    count: rows.length,
    getScrollElement: () => scrollElement,
    initialOffset: () => scrollElement.scrollTop,
    observeElementRect: observeScrollElementRect,
    observeElementOffset: observeScrollElementOffset,
    measureElement: measureShownRow,
    getItemKey: (index) => rows[index]?.rowId ?? index,
    estimateSize: () => RESOURCE_PICKER_ROW_ESTIMATE_PX,
    overscan: RESOURCE_PICKER_VIRTUAL_OVERSCAN,
    scrollMargin,
    rangeExtractor: (range) => getRenderedRowIndexes(range, rows),
    // Row measurements apply in the next frame, not inside the observer
    // callback, as in the search results list.
    useAnimationFrameWithResizeObserver: true,
  });
  const nodes: ReactNode[] = [];
  let renderedEnd = 0;
  for (const virtualItem of virtualizer.getVirtualItems()) {
    const listRow = rows[virtualItem.index];
    if (listRow == null) {
      continue;
    }
    // Reuse the row object when its data has the same values.
    const row = props.rowIdentity.keep(props.resolveRow?.(listRow) ?? listRow);
    const start = virtualItem.start - scrollMargin;
    if (start > renderedEnd) {
      nodes.push(
        <div
          key={`spacer-before:${row.rowId}`}
          aria-hidden="true"
          style={{ height: start - renderedEnd }}
        />,
      );
    }
    nodes.push(
      <ResourcePickerVirtualRow
        key={row.rowId}
        index={virtualItem.index}
        row={row}
        measureElement={virtualizer.measureElement}
        listProps={props.listProps}
        logic={props.logic}
        expandedRowIds={props.expandedRowIds}
      />,
    );
    renderedEnd = virtualItem.end - scrollMargin;
  }
  const totalSize = virtualizer.getTotalSize();
  if (totalSize > renderedEnd) {
    nodes.push(
      <div
        key="spacer-end"
        aria-hidden="true"
        style={{ height: totalSize - renderedEnd }}
      />,
    );
  }
  return <>{nodes}</>;
}
/**
 * Keep rows with custom content mounted outside the viewport. Also keep
 * active, highlighted, and dragged rows, and drop targets.
 */
function isPinnedRow(row: ResourcePickerRow): boolean {
  return (
    row.customContent != null ||
    row.active === true ||
    row.highlighted === true ||
    row.dragging === true ||
    row.dropTarget === true
  );
}
function getRenderedRowIndexes(
  range: Range,
  rows: ResourcePickerRow[],
): number[] {
  const rangeIndexes = defaultRangeExtractor(range);
  const firstIndex = rangeIndexes[0] ?? 0;
  const lastIndex = rangeIndexes[rangeIndexes.length - 1] ?? -1;
  const pinnedIndexes: number[] = [];
  rows.forEach((row, index) => {
    if ((index < firstIndex || index > lastIndex) && isPinnedRow(row)) {
      pinnedIndexes.push(index);
    }
  });
  if (pinnedIndexes.length === 0) {
    return rangeIndexes;
  }
  return [...rangeIndexes, ...pinnedIndexes].sort((a, b) => a - b);
}
function ResourcePickerVirtualRow(props: {
  index: number;
  row: ResourcePickerRow;
  measureElement: (element: HTMLDivElement | null) => void;
  listProps: ResourcePickerRowListProps;
  logic: ResourcePickerListLogic;
  expandedRowIds: Record<string, boolean>;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const { measureElement } = props;
  // Effect: registers this row's DOM element with the virtualizer for measuring while it is mounted.
  useLayoutEffect(() => {
    measureElement(rowRef.current);
    return () => measureElement(null);
  }, [measureElement]);
  return (
    <div
      ref={rowRef}
      data-index={props.index}
      role="none"
      className="flex min-w-0 flex-col"
    >
      {renderRow(props.row, props.listProps, props.logic, props.expandedRowIds)}
    </div>
  );
}
