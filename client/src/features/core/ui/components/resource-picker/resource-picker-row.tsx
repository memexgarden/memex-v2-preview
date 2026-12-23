import { Fragment, type PointerEvent, type ReactNode } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { ResourceRow } from "@/features/core/ui/components/resource-row";
import { TreeItemExpander } from "@/features/core/ui/project-registry/tree/tree";
import {
  DotIcon,
  EllipsisIcon,
  EyeIcon,
  GripVerticalIcon,
  PlusIcon,
} from "@/features/icons/ui";
import type { ResourcePickerRow } from "./types";
import type { ResourcePickerListLogic } from "./resource-picker-list-logic";
import { ViewWriterAvatar } from "./resource-row-images";
import type { ResourcePickerRowListProps } from "./row-list-props";

type RowExpansionLogic = Pick<
  ResourcePickerListLogic,
  "isRowExpanded" | "toggleRowExpansion"
>;

export function renderRow(
  row: ResourcePickerRow,
  props: ResourcePickerRowListProps,
  logic: RowExpansionLogic,
  expandedRowIds: Record<string, boolean>,
): ReactNode {
  if (row.customContent != null) {
    return <Fragment key={row.rowId}>{row.customContent}</Fragment>;
  }
  const isExpanded = logic.isRowExpanded(row, expandedRowIds);
  const itemType =
    row.type === "create-tag" || row.type === "create-folder"
      ? "create-item"
      : row.type;
  const canUseDragEvents =
    props.internalReorderEnabled === true ||
    props.folderMemberDragEnabled === true ||
    props.searchResultDropEnabled === true ||
    props.folderMemberDropEnabled === true;
  const canDrag =
    row.allowDrag === true &&
    props.mode !== "readonly" &&
    props.touchMode !== true &&
    (props.internalReorderEnabled === true ||
      props.folderMemberDragEnabled === true);
  const childRows =
    row.type === "view" && isExpanded && viewRowHasTags(row)
      ? (row.viewTagRows ?? [])
      : [];
  const viewEmoji = row.view?.favicon?.trim();
  const reserveIconSlot = props.reserveIconSlot === true;
  return (
    <Fragment key={row.rowId}>
      <ResourceRow
        id={row.elementId}
        itemType={itemType}
        title={
          reserveIconSlot
            ? row.title
            : renderViewRowTitle(row.title, row.view?.favicon)
        }
        reserveIconSlot={reserveIconSlot}
        subtitle={row.subtitle}
        className="group/resource-row"
        inset={props.variant === "filterSidebar"}
        role="treeitem"
        depth={row.depth}
        size={row.size}
        dropDepth={row.dropDepth}
        tabIndex={row.disabled ? undefined : 0}
        aria-selected={row.selected === true}
        aria-expanded={getRowAriaExpanded(row, isExpanded)}
        active={row.active === true}
        selected={row.selected === true}
        highlighted={row.highlighted === true}
        disabled={row.disabled === true}
        muted={row.muted === true}
        unread={row.unread === true}
        creationItem={row.type === "create-tag" || row.type === "create-folder"}
        dragging={row.dragging === true}
        dropTarget={row.dropTarget === true}
        dropPosition={row.dropPosition}
        touchMode={props.touchMode === true}
        leadingControl={renderLeadingControl(row, props, logic, isExpanded)}
        leadingIcon={
          renderLeadingIcon(row, props, logic, isExpanded) ??
          (reserveIconSlot && viewEmoji ? (
            <span aria-hidden="true">{viewEmoji}</span>
          ) : undefined)
        }
        trailingContent={renderTrailingContent(row, props)}
        hideTrailingOnHover={row.hideTrailingOnHover}
        hoverActions={renderHoverActions(row, props)}
        forceHoverActionsVisible={row.addChildActive === true}
        menuButtonPosition={row.menuButtonPosition}
        menuActions={row.menuActions ?? []}
        menuOpen={props.openMenuRowId === row.rowId}
        menuAriaLabel={
          row.menuAriaLabel ?? `${rowLabel(row)} actions for "${row.title}"`
        }
        onMenuAction={(action) => props.onMenuAction?.(row, action)}
        onMenuOpen={
          props.onMenuOpen
            ? (target) => props.onMenuOpen?.(row, target)
            : undefined
        }
        data-resource-picker-row-id={row.rowId}
        data-resource-picker-row-type={row.type}
        data-resource-picker-internal-reorder-enabled={
          props.internalReorderEnabled === true ? "true" : undefined
        }
        data-resource-picker-folder-member-drag-enabled={
          props.folderMemberDragEnabled === true ? "true" : undefined
        }
        data-resource-picker-search-drop-enabled={
          props.searchResultDropEnabled === true ? "true" : undefined
        }
        data-resource-picker-folder-member-drop-enabled={
          props.folderMemberDropEnabled === true ? "true" : undefined
        }
        {...row.dataAttributes}
        draggable={canDrag}
        onDragStart={(event) => {
          if (!canDrag) {
            return;
          }
          props.onRowDragStart?.(row, event);
        }}
        onDragOver={(event) => {
          if (!canUseDragEvents) {
            return;
          }
          props.onRowDragOver?.(row, event);
        }}
        onDragLeave={(event) => {
          if (!canUseDragEvents) {
            return;
          }
          props.onRowDragLeave?.(row, event);
        }}
        onDrop={(event) => {
          if (!canUseDragEvents) {
            return;
          }
          props.onRowDrop?.(row, event);
        }}
        onDragEnd={(event) => {
          if (!canDrag) {
            return;
          }
          props.onRowDragEnd?.(row, event);
        }}
        onMouseEnter={() => props.onRowMouseEnter?.(row)}
        onMouseLeave={() => props.onRowMouseLeave?.(row)}
        onClick={(event) => {
          event.stopPropagation();
          void props.onSelectRow?.(row, event);
        }}
      />
      {childRows.map((childRow) =>
        renderRow(
          {
            ...childRow,
            depth: childRow.depth ?? (row.depth ?? 0) + 1,
          },
          props,
          logic,
          expandedRowIds,
        ),
      )}
    </Fragment>
  );
}
/** A view row expands to its tag rows, so it has a caret only when it has some. */
function viewRowHasTags(row: ResourcePickerRow): boolean {
  return (row.viewTagRows?.length ?? 0) > 0;
}
/** A view row's title: its favicon emoji, if it has one, before the title text. */
export function renderViewRowTitle(
  title: ReactNode,
  favicon: string | undefined,
): ReactNode {
  const emoji = favicon?.trim();
  if (!emoji) {
    return title;
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span aria-hidden="true" className="shrink-0">
        {emoji}
      </span>
      <span className="truncate">{title}</span>
    </span>
  );
}
function rowLabel(row: ResourcePickerRow): string {
  if (row.type === "folder") return "Folder";
  if (row.type === "view") return "View";
  return "Tag";
}
function getRowAriaExpanded(
  row: ResourcePickerRow,
  isExpanded: boolean,
): boolean | undefined {
  if (row.type === "view") {
    return viewRowHasTags(row) ? isExpanded : undefined;
  }
  if (row.type === "folder" || row.expanded != null) {
    return isExpanded;
  }
  return undefined;
}
function renderLeadingControl(
  row: ResourcePickerRow,
  props: ResourcePickerRowListProps,
  logic: RowExpansionLogic,
  isExpanded: boolean,
): ReactNode {
  if (row.leadingControl != null) {
    return row.leadingControl;
  }
  if (row.type === "folder" || (row.type === "view" && viewRowHasTags(row))) {
    return (
      <TreeItemExpander
        expanded={isExpanded}
        label={`${row.type} "${row.title}"`}
        onToggle={() => logic.toggleRowExpansion(row)}
      />
    );
  }
  if (row.type === "tag" && (row.depth ?? 0) > 0) {
    return <DotIcon size="12px" className="shrink-0" />;
  }
  return undefined;
}
function renderLeadingIcon(
  row: ResourcePickerRow,
  props: ResourcePickerRowListProps,
  logic: RowExpansionLogic,
  isExpanded: boolean,
): ReactNode {
  if (row.leadingIcon != null) {
    return row.leadingIcon === false ? undefined : row.leadingIcon;
  }
  if (row.type === "content-scope" && row.leadingControl != null) {
    return undefined;
  }
  if (row.type === "content-scope") {
    return <EyeIcon size="14px" className="shrink-0" />;
  }
  return undefined;
}
function renderTrailingContent(
  row: ResourcePickerRow,
  props: ResourcePickerRowListProps,
): ReactNode {
  if (row.trailingContent != null) {
    return row.trailingContent;
  }
  if (row.type === "view" && row.writerGrants && row.writerGrants.length > 0) {
    return (
      <span
        data-feature-part="ViewWriterActionsSlot"
        {...{}}
        className={cn(
          "relative w-7 h-6 shrink-0 basis-7 inline-flex items-center justify-end",
          undefined,
        )}
      >
        <span
          data-feature-part="ViewWriterAvatarGroup"
          {...{
            "aria-label": "Write access",
          }}
          className="group-hover/resource-row:opacity-0 group-focus-within/resource-row:opacity-0 group-hover/resource-row:pointer-events-none group-focus-within/resource-row:pointer-events-none inline-flex items-center justify-end"
        >
          {row.writerGrants.slice(0, 3).map((grant) => (
            <ViewWriterAvatar
              key={grant.userId}
              grant={grant}
              imageResolverBgModules={props.imageResolverBgModules}
            />
          ))}
        </span>
        <span
          data-feature-part="ViewRowDotsSlot"
          {...{
            "aria-hidden": "true",
          }}
          className="group-hover/resource-row:opacity-100 group-focus-within/resource-row:opacity-100 absolute inset-0 inline-flex items-center justify-center opacity-0 pointer-events-none"
        >
          <EllipsisIcon size="18px" className="shrink-0" />
        </span>
      </span>
    );
  }
  return null;
}
function renderHoverActions(
  row: ResourcePickerRow,
  props: ResourcePickerRowListProps,
): ReactNode {
  const actions: ReactNode[] = [];
  if (row.hoverActions != null) {
    actions.push(<Fragment key="custom">{row.hoverActions}</Fragment>);
  }
  if (
    row.type === "folder" &&
    props.mode !== "readonly" &&
    props.onAddFolderChild != null
  ) {
    actions.push(
      <span
        key="add-child"
        data-feature-part="LegacyActionContainer"
        {...{
          "data-tag-picker-action-container": "desktop",
        }}
        className={cn(
          "flex items-center group-hover/resource-row:opacity-100 group-focus-within/resource-row:opacity-100 group-hover/resource-row:visible group-focus-within/resource-row:visible group-hover/resource-row:pointer-events-auto group-focus-within/resource-row:pointer-events-auto",
          row.addChildActive === true
            ? "opacity-100 visible pointer-events-auto"
            : "opacity-0 invisible pointer-events-none",
        )}
      >
        <Button
          aria-label={`Add to folder "${row.title}"`}
          onClick={(event) => {
            event.stopPropagation();
            const actionContainer = event.currentTarget.closest(
              '[data-tag-picker-action-container="desktop"]',
            );
            if (actionContainer instanceof HTMLElement) {
              actionContainer.style.opacity = "1";
              actionContainer.style.visibility = "visible";
              actionContainer.style.pointerEvents = "auto";
            }
            const rowElement = event.currentTarget.closest(
              "[data-tag-picker-row-id]",
            );
            if (rowElement instanceof HTMLElement) {
              rowElement.setAttribute(
                "data-tag-picker-folder-add-active",
                "true",
              );
            }
            if (event.currentTarget instanceof HTMLElement) {
              props.onAddFolderChild?.(row, event.currentTarget);
            }
          }}
          variant={"ghost"}
          size={"icon-xs"}
        >
          {<PlusIcon className="shrink-0" />}
        </Button>
      </span>,
    );
  }
  if (
    row.allowReorderHandle === true &&
    props.internalReorderEnabled === true &&
    props.onReorderHandlePointerDown != null
  ) {
    actions.push(
      <Button
        key="reorder"
        data-feature-part="PickerIconButton"
        {...{
          type: "button",
          draggable: true,
          "aria-label": `Reorder ${row.type} "${row.title}"`,
          "data-tag-picker-action": "reorder",
          onClick: (event) => event.stopPropagation(),
          onPointerDown: (event: PointerEvent<HTMLButtonElement>) =>
            props.onReorderHandlePointerDown?.(row, event),
          onDragStart: (event) => props.onRowDragStart?.(row, event),
          onDragEnd: (event) => props.onRowDragEnd?.(row, event),
          children: (
            <>
              <GripVerticalIcon size="18px" className="shrink-0" />
            </>
          ),
          variant: "ghost",
          size: "icon-xs",
        }}
      />,
    );
  }
  return actions.length > 0 ? (
    <span
      data-feature-part="RowActionSlot"
      {...{}}
      className={cn("inline-flex items-center gap-1", undefined)}
    >
      {actions}
    </span>
  ) : null;
}
