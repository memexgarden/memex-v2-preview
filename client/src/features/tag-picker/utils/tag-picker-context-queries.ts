import { getVisibleNodes } from "../ui/visible-nodes";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import type { TagPickerTreeNode } from "../ui/tag-picker-logic-types";

type TagPickerContextQueriesDeps = Pick<
  TagPickerOperationContext,
  "deps" | "runtime" | "getState" | "getInputs" | "getSnapshot"
>;

export function isTouchMode(ctx: TagPickerContextQueriesDeps): boolean {
  return !ctx.deps.globalLogic.state.deviceInfo.shouldUseHoverInteractions;
}

export function isMobileFullscreen(ctx: TagPickerContextQueriesDeps): boolean {
  return ctx.getInputs().fullscreen === true && isTouchMode(ctx);
}

export function isInMobileEditMode(ctx: TagPickerContextQueriesDeps): boolean {
  return isMobileFullscreen(ctx) && ctx.getState().isMobileEditMode;
}

export function isReadOnly(ctx: TagPickerContextQueriesDeps): boolean {
  return ctx.getInputs().readOnly === true;
}

export function isTagOnlyPicker(ctx: TagPickerContextQueriesDeps): boolean {
  return ctx.getInputs().hideFolders === true;
}

export function isReorderingDisabled(
  ctx: TagPickerContextQueriesDeps,
): boolean {
  return ctx.getInputs().hideFolders === true;
}

export function findVisibleNode(
  ctx: TagPickerContextQueriesDeps,
  rowId: string,
): TagPickerTreeNode | undefined {
  return getVisibleNodes(ctx.getSnapshot()).find(
    (candidate) => candidate.rowId === rowId,
  );
}

/** Focuses the search field, except on touch devices and in editors. */
export function focusSearch(ctx: TagPickerContextQueriesDeps): void {
  if (isTouchMode(ctx)) {
    return;
  }
  if (ctx.getInputs().displayContext !== "editor") {
    ctx.runtime.searchElement?.focus();
  }
}

export function focusSearchWithoutScroll(
  ctx: TagPickerContextQueriesDeps,
): void {
  ctx.runtime.searchElement?.focus({ preventScroll: true });
}

/** Keyboard navigation keeps focus in the search field. */
export function navigate(ctx: TagPickerContextQueriesDeps, key: string): void {
  if (ctx.getInputs().displayContext !== "editor") {
    ctx.runtime.searchElement?.focus();
  }
  ctx.getInputs().onNavigate?.(key);
}

// DOM elements the picker's handlers read, set by ref callbacks.
export function setSearchElement(
  ctx: TagPickerContextQueriesDeps,
  element: HTMLInputElement | null,
): void {
  ctx.runtime.searchElement = element;
}

export function setTagListElement(
  ctx: TagPickerContextQueriesDeps,
  element: HTMLDivElement | null,
): void {
  ctx.runtime.tagListElement = element;
}

export function setDragPreviewElement(
  ctx: TagPickerContextQueriesDeps,
  element: HTMLDivElement | null,
): void {
  ctx.runtime.dragPreviewElement = element;
}

export function setDragPreviewTitleElement(
  ctx: TagPickerContextQueriesDeps,
  element: HTMLSpanElement | null,
): void {
  ctx.runtime.dragPreviewTitleElement = element;
}

export function setDragPreviewHintElement(
  ctx: TagPickerContextQueriesDeps,
  element: HTMLSpanElement | null,
): void {
  ctx.runtime.dragPreviewHintElement = element;
}

export function usesStaticTagSource(
  ctx: TagPickerContextQueriesDeps,
  snapshot = ctx.getSnapshot(),
): boolean {
  return (
    snapshot.props.libraryResources != null ||
    snapshot.props.tagEntities != null
  );
}
