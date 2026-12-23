import { shouldEnableViewMode } from "./tag-picker-selectors";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import type { TagPickerLogicState } from "../ui/tag-picker-logic-types";

type TagPickerViewStateOperationsDeps = Pick<
  TagPickerOperationContext,
  "getState" | "setState" | "getSnapshot"
>;

export function setPickerMode(
  ctx: TagPickerViewStateOperationsDeps,
  pickerMode: TagPickerLogicState["pickerMode"],
) {
  if (pickerMode === "views" && !shouldEnableViewMode(ctx)) {
    return;
  }
  ctx.setState({ pickerMode });
}

export function toggleFolderExpansion(
  ctx: TagPickerViewStateOperationsDeps,
  folderId: string,
) {
  const expandedFolders = { ...ctx.getState().expandedFolders };
  if (expandedFolders[folderId]) {
    delete expandedFolders[folderId];
  } else {
    expandedFolders[folderId] = true;
  }
  ctx.setState({ expandedFolders });
}

export function isViewRowExpanded(
  ctx: TagPickerViewStateOperationsDeps,
  rowId: string,
  snapshot = ctx.getSnapshot(),
): boolean {
  return snapshot.state.expandedViewRows[rowId] === true;
}

export function toggleViewRowExpansion(
  ctx: TagPickerViewStateOperationsDeps,
  rowId: string,
) {
  const expandedViewRows = { ...ctx.getState().expandedViewRows };
  if (expandedViewRows[rowId]) {
    delete expandedViewRows[rowId];
  } else {
    expandedViewRows[rowId] = true;
  }
  ctx.setState({ expandedViewRows });
}

export function openFavoriteAddMenu(
  ctx: TagPickerViewStateOperationsDeps,
  target: HTMLElement,
  folderId?: string,
) {
  ctx.setState({
    favoriteAddMode: undefined,
    favoriteAddMenuTarget: target,
    favoriteAddPopoutTarget: target,
    favoriteAddFolderId: folderId,
  });
}

export function closeFavoriteAddMenu(ctx: TagPickerViewStateOperationsDeps) {
  ctx.setState({ favoriteAddMenuTarget: undefined });
}

export function setFavoriteAddMode(
  ctx: TagPickerViewStateOperationsDeps,
  favoriteAddMode: TagPickerLogicState["favoriteAddMode"],
) {
  ctx.setState({
    favoriteAddMode,
    favoriteAddMenuTarget: undefined,
    creatingInFolderId: undefined,
    creatingType: undefined,
    creatingAtTop: undefined,
    newEntryName: undefined,
    editingTagId: undefined,
    editingRowId: undefined,
  });
}

export function closeFavoriteAddPopout(ctx: TagPickerViewStateOperationsDeps) {
  ctx.setState({
    favoriteAddMode: undefined,
    favoriteAddMenuTarget: undefined,
    favoriteAddPopoutTarget: undefined,
    favoriteAddFolderId: undefined,
    query: "",
  });
}

export function openAutoTaggingManagerForTag(
  ctx: TagPickerViewStateOperationsDeps,
  tagId: string,
) {
  ctx.setState({ autoTaggingManagerInitialAddTagId: tagId });
}

export function closeAutoTaggingManager(ctx: TagPickerViewStateOperationsDeps) {
  ctx.setState({ autoTaggingManagerInitialAddTagId: null });
}

export function togglePlusMenu(
  ctx: TagPickerViewStateOperationsDeps,
  folderId: string,
) {
  const openPlusMenuFolderIds = new Set(ctx.getState().openPlusMenuFolderIds);
  if (openPlusMenuFolderIds.has(folderId)) {
    openPlusMenuFolderIds.delete(folderId);
  } else {
    openPlusMenuFolderIds.clear();
    openPlusMenuFolderIds.add(folderId);
  }
  ctx.setState({ openPlusMenuFolderIds });
}

export function closePlusMenus(ctx: TagPickerViewStateOperationsDeps): void {
  ctx.setState({ openPlusMenuFolderIds: new Set() });
}

export function setFocusedRowId(
  ctx: TagPickerViewStateOperationsDeps,
  rowId: string | undefined,
) {
  ctx.setState({ focusedRowId: rowId });
}

export function setMobileEditMode(
  ctx: TagPickerViewStateOperationsDeps,
  isMobileEditMode: boolean,
) {
  ctx.setState({
    isMobileEditMode,
    openPlusMenuFolderIds: new Set(),
    ...(isMobileEditMode
      ? {}
      : {
          creatingInFolderId: undefined,
          creatingType: undefined,
          editingTagId: undefined,
          editingRowId: undefined,
          editingTagName: undefined,
          newEntryName: undefined,
        }),
  });
}

export function openRowMenu(
  ctx: TagPickerViewStateOperationsDeps,
  rowId: string,
  target: HTMLElement,
) {
  ctx.setState({ rowMenuRowId: rowId, rowMenuTarget: target });
}

export function closeRowMenu(ctx: TagPickerViewStateOperationsDeps) {
  ctx.setState({ rowMenuRowId: undefined, rowMenuTarget: undefined });
}

export function setDragPosition(
  ctx: TagPickerViewStateOperationsDeps,
  pos: { x: number; y: number } | undefined,
) {
  ctx.setState({ dragPosition: pos });
}

export function expandFolder(
  ctx: TagPickerViewStateOperationsDeps,
  folderId: string,
) {
  if (ctx.getState().expandedFolders[folderId]) {
    return;
  }

  ctx.setState({
    expandedFolders: {
      ...ctx.getState().expandedFolders,
      [folderId]: true,
    },
  });
}

export function setNewEntryName(
  ctx: TagPickerViewStateOperationsDeps,
  name: string,
) {
  ctx.setState({ newEntryName: name });
}

export function setEditingTagName(
  ctx: TagPickerViewStateOperationsDeps,
  name: string,
) {
  if (ctx.getState().editingTagId === "new-entry") {
    ctx.setState({ newEntryName: name });
  } else {
    ctx.setState({ editingTagName: name });
  }
}

export function cancelRename(ctx: TagPickerViewStateOperationsDeps) {
  ctx.setState({
    editingTagId: undefined,
    editingRowId: undefined,
    editingTagName: undefined,
  });
}
