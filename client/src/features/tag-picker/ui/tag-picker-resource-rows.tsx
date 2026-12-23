import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { ResourcePickerRow } from "@/features/core/ui/components/resource-picker/types";
import { TagPickerEditRow } from "./edit-row";
import { buildTagNodeResourceRow } from "./resource-row-mapper";
import { buildTagNodeRowDetails } from "./tag-picker-row-details";
import type { TagPickerLogic } from "./tag-picker-logic";
import type {
  TagPickerLogicState,
  TagPickerTreeNode,
} from "./tag-picker-logic-types";
import type { TagPickerRenderSnapshot } from "./tree-model";

export function buildTagPickerResourceRows({
  displayedNodes,
  state,
  logic,
  renderSnapshot,
  selectedTagIds,
  selectedViewId,
  isReadOnly,
  isTagOnlyPicker,
  isTouchMode,
  isMobileEditMode,
  allowAutoTagRuleActions,
  currentUserId,
  stopKeyPropagation,
}: {
  displayedNodes: TagPickerTreeNode[];
  state: TagPickerLogicState;
  logic: TagPickerLogic;
  renderSnapshot: TagPickerRenderSnapshot;
  selectedTagIds: ReadonlySet<string>;
  selectedViewId: string | undefined;
  isReadOnly: boolean;
  isTagOnlyPicker: boolean;
  isTouchMode: boolean;
  isMobileEditMode: boolean;
  allowAutoTagRuleActions: boolean;
  currentUserId: string | undefined;
  stopKeyPropagation: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
}) {
  const renderEditRow = (tagNode: (typeof displayedNodes)[number]) => (
    <TagPickerEditRow
      key={tagNode.rowId}
      tagNode={tagNode}
      state={state}
      logic={logic}
      isTouchMode={isTouchMode}
      stopKeyPropagation={stopKeyPropagation}
    />
  );

  // The fields the list reads to key, place and pin a row. The list asks
  // `tagNodeRowDetails` for the rest only for the rows that it renders.
  const tagNodeToResourceRow = (
    tagNode: (typeof displayedNodes)[number],
  ): ResourcePickerRow =>
    buildTagNodeResourceRow({
      tagNode,
      state,
      selectedTagIds,
      selectedViewId: selectedViewId,
      rowElementIdPrefix: logic.rowElementIdPrefix,
      isReadOnly,
      isTagOnlyPicker,
      isTouchMode,
      isMobileEditMode,
      renderEditRow,
    });

  const renderEditingResourcePickerRow = (
    editingRowId: string,
  ): ResourcePickerRow => {
    const editingNode = {
      id: "new-entry",
      rowId: editingRowId,
      name: state.newEntryName ?? "",
      type:
        state.creatingType === "folder"
          ? ("folder" as const)
          : ("tag" as const),
      isExpanded: false,
      depth: 0,
      parent_id: state.creatingInFolderId ?? "",
      position: Infinity,
    };
    return {
      id: editingNode.id,
      rowId: editingNode.rowId,
      type: state.creatingType === "folder" ? "create-folder" : "create-tag",
      title: editingNode.name,
      customContent: renderEditRow(editingNode),
    };
  };

  const displayedResourcePickerRows = displayedNodes.map((tagNode) =>
    tagNodeToResourceRow(tagNode),
  );
  const displayedNodesByRowId = new Map<
    string,
    (typeof displayedNodes)[number]
  >(displayedNodes.map((tagNode) => [tagNode.rowId, tagNode]));
  const resolveResourcePickerRow = (
    row: ResourcePickerRow,
  ): ResourcePickerRow => {
    const tagNode = displayedNodesByRowId.get(row.rowId);
    return tagNode == null || row.customContent != null
      ? row
      : {
          ...row,
          ...buildTagNodeRowDetails({
            tagNode,
            state,
            logic,
            renderSnapshot,
            isReadOnly,
            isMobileEditMode,
            allowAutoTagRuleActions,
            currentUserId,
            selectedTagIds,
          }),
        };
  };
  const editingRowId = state.editingRowId;
  // A new tag or folder being named is shown even where the list hides it.
  const resourcePickerRows: ResourcePickerRow[] =
    editingRowId &&
    !displayedResourcePickerRows.some((row) => row.rowId === editingRowId)
      ? [
          ...displayedResourcePickerRows,
          renderEditingResourcePickerRow(editingRowId),
        ]
      : displayedResourcePickerRows;
  // Only the row that owns the open menu, or the view row of its tag row.
  const rowMenuRowId = state.rowMenuRowId;
  const rowMenu =
    rowMenuRowId == null
      ? undefined
      : findResourcePickerRow(
          resourcePickerRows
            .filter(
              (row) =>
                rowMenuRowId === row.rowId ||
                rowMenuRowId.startsWith(`${row.rowId}-`),
            )
            .map(resolveResourcePickerRow),
          rowMenuRowId,
        );

  return { resourcePickerRows, resolveResourcePickerRow, rowMenu };
}

function findResourcePickerRow(
  rows: ResourcePickerRow[],
  rowId: string | undefined,
): ResourcePickerRow | undefined {
  if (rowId == null) {
    return undefined;
  }

  for (const row of rows) {
    if (row.rowId === rowId) {
      return row;
    }

    const childRow = findResourcePickerRow(row.viewTagRows ?? [], rowId);
    if (childRow != null) {
      return childRow;
    }
  }

  return undefined;
}
