import { Fragment } from "react";
import {
  ResourceRow,
  type ResourceRowMenuAction,
} from "@/features/core/ui/components/resource-row";
import { TreeItemExpander } from "@/features/core/ui/project-registry/tree/tree";
import { renderViewRowTitle } from "@/features/core/ui/components/resource-picker/resource-picker-row";
import { BotIcon, DotIcon, ListPlusIcon } from "@/features/icons/ui";
import type { ViewListItem } from "@app/common/features/views/types";
import { SharedTagOwnerAvatar } from "./tag-picker-shared-tag-owner-avatar";
import type { TagPickerLogic } from "./tag-picker-logic";
import type { TagPickerLogicState } from "./tag-picker-logic-types";
import type { TagPickerRenderSnapshot } from "./tree-model";

export type TagPickerViewRowContext = {
  state: TagPickerLogicState;
  logic: TagPickerLogic;
  renderSnapshot: TagPickerRenderSnapshot;
  selectedTagIds: ReadonlySet<string>;
  selectedViewId: string | undefined;
  isTouchMode: boolean;
  shouldUseHoverInteractions: boolean;
  allowAutoTagRuleActions: boolean;
  currentUserId: string | undefined;
};

function renderExpandedViewTagRows(
  context: TagPickerViewRowContext,
  view: ViewListItem,
  viewRowId: string,
  depth: number,
) {
  const { logic, renderSnapshot } = context;
  return logic.isViewRowExpanded(viewRowId, renderSnapshot)
    ? logic
        .getViewTagEntities(view, renderSnapshot)
        .map((tag, index) =>
          renderExpandedViewTagRow(context, view, viewRowId, depth, tag, index),
        )
    : null;
}

function renderExpandedViewTagRow(
  context: TagPickerViewRowContext,
  view: ViewListItem,
  viewRowId: string,
  depth: number,
  tag: ReturnType<TagPickerLogic["getViewTagEntities"]>[number],
  index: number,
) {
  const {
    state,
    logic,
    renderSnapshot,
    selectedTagIds,
    isTouchMode,
    shouldUseHoverInteractions,
    allowAutoTagRuleActions,
    currentUserId,
  } = context;
  const tagRowId = `${viewRowId}-tag-${tag.id}-${index}`;
  const tagUserId = tag.user_id?.trim();
  const isNonOwnedTag =
    tagUserId != null && currentUserId != null && tagUserId !== currentUserId;
  const sharedTagOwnerAvatar = isNonOwnedTag ? (
    <SharedTagOwnerAvatar view={view} userId={tagUserId} />
  ) : undefined;
  const tagNode = {
    id: tag.id,
    rowId: tagRowId,
    name: tag.name,
    type: "tag" as const,
    user_id: tag.user_id,
    isExpanded: false,
    depth,
    parent_id: viewRowId,
    position: index,
  };
  const isSelected = selectedTagIds.has(tag.id);
  const rowMenuActions: ResourceRowMenuAction[] = [
    ...(allowAutoTagRuleActions &&
    !isNonOwnedTag &&
    !logic.isSpecialTag(tag.id, renderSnapshot)
      ? [
          {
            id: "add-auto-tag-rule",
            label: "Add Rule",
            icon: ListPlusIcon,
          },
        ]
      : []),
    {
      id: "add-to-ai",
      label: "Add to AI",
      icon: BotIcon,
      tooltip: "Ask questions about anything with this tag",
    },
  ];

  return (
    <ResourceRow
      key={tagRowId}
      itemType="tag"
      title={tag.name}
      highlighted={state.focusedRowId === tagRowId}
      selected={isSelected}
      touchMode={isTouchMode}
      dropTarget={state.dropTargetRowId === tagRowId}
      dropPosition={
        state.dropTargetRowId === tagRowId ? state.dropPosition : undefined
      }
      leadingControl={<DotIcon size={"12px"} className="shrink-0" />}
      trailingContent={sharedTagOwnerAvatar}
      menuButtonPosition={
        sharedTagOwnerAvatar != null ? "beforeTrailing" : undefined
      }
      menuActions={rowMenuActions}
      menuAriaLabel={`Tag actions for "${tag.name}"`}
      onMenuAction={(action) => logic.runTagMenuAction(tag, action)}
      data-view-expanded-tag-row-id={tagRowId}
      depth={depth}
      onMouseEnter={() =>
        shouldUseHoverInteractions ? logic.setFocusedRowId(tagRowId) : undefined
      }
      onMouseLeave={() => logic.leaveRow(tagRowId)}
      onDragOver={(event) =>
        logic.handleSearchResultTagDragOver(
          {
            rowId: tagRowId,
            tagId: tag.id,
            depth,
          },
          event,
        )
      }
      onDragLeave={() => logic.leaveSearchResultDropRow(tagRowId)}
      onDrop={(event) => {
        void logic.handleSearchResultTagDrop(
          {
            rowId: tagRowId,
            tagId: tag.id,
          },
          event,
        );
      }}
      onClick={(event) => logic.selectTagRow(event, tagRowId, tagNode)}
    />
  );
}

export function renderStandaloneViewRow({
  context,
  view,
  index,
}: {
  context: TagPickerViewRowContext;
  view: ViewListItem;
  index: number;
}) {
  const {
    state,
    logic,
    renderSnapshot,
    selectedViewId,
    isTouchMode,
    shouldUseHoverInteractions,
  } = context;
  const rowId = `view-list-${view.id}-${index}`;
  const menuActions = logic.getViewMenuActions(view, renderSnapshot);
  // A view expands to its tag rows, so it has a caret only when it has some.
  const hasTags = logic.getViewTagEntities(view, renderSnapshot).length > 0;
  const isExpanded = hasTags && logic.isViewRowExpanded(rowId, renderSnapshot);

  return (
    <Fragment key={rowId}>
      <ResourceRow
        itemType="view"
        title={renderViewRowTitle(view.title, view.favicon)}
        highlighted={state.focusedRowId === rowId}
        selected={view.id === selectedViewId}
        touchMode={isTouchMode}
        aria-expanded={hasTags ? isExpanded : undefined}
        leadingControl={
          hasTags ? (
            <TreeItemExpander
              expanded={isExpanded}
              label={`view "${view.title}"`}
              onToggle={() => logic.toggleViewRowExpansion(rowId)}
            />
          ) : undefined
        }
        menuActions={menuActions}
        menuAriaLabel={`View actions for "${view.title}"`}
        onMenuAction={(action) => logic.runViewMenuAction(view, action)}
        data-tag-picker-row-id={rowId}
        onMouseEnter={() =>
          shouldUseHoverInteractions ? logic.setFocusedRowId(rowId) : undefined
        }
        onMouseLeave={() => logic.leaveRow(rowId)}
        onClick={(event) => logic.selectViewRow(event, rowId, view)}
      />
      {renderExpandedViewTagRows(context, view, rowId, 1)}
    </Fragment>
  );
}
