import {
  isFormElement,
  isInsideEditor,
} from "@/features/core/utils/editor-detection";

const PENDING_PDF_IMAGE_SELECTION_CREATION_GRACE_MS = 350;
const PENDING_PDF_IMAGE_SELECTION_INTERACTION_PADDING_PX = 24;

function getClientPointFromEvent(
  event: Event,
): { x: number; y: number } | null {
  if (
    "clientX" in event &&
    typeof event.clientX === "number" &&
    "clientY" in event &&
    typeof event.clientY === "number"
  ) {
    return { x: event.clientX, y: event.clientY };
  }

  const changedTouches =
    "changedTouches" in event
      ? (event.changedTouches as TouchList | undefined)
      : undefined;
  const touches =
    "touches" in event ? (event.touches as TouchList | undefined) : undefined;
  const touch = changedTouches?.[0] ?? touches?.[0];

  return touch ? { x: touch.clientX, y: touch.clientY } : null;
}

export function isSelectionEventInsideEditor(params: {
  event?: MouseEvent | KeyboardEvent | TouchEvent | Event;
  ownerDocument: Document;
  ownerWindow: Window["window"];
}): boolean {
  const { event, ownerWindow } = params;
  if (!event) {
    return isInsideEditor(event, params.ownerDocument);
  }

  if (event.type === "keyup" || event.type === "keydown") {
    return isInsideEditor(event, params.ownerDocument);
  }

  const path = event.composedPath?.() ?? [];
  for (const node of path) {
    if (!(node instanceof ownerWindow.HTMLElement)) {
      continue;
    }

    if (node.closest(".memex-editor-wrapper")) {
      return true;
    }

    if (
      node.isContentEditable ||
      isFormElement(node) ||
      node.closest('[contenteditable="true"]') ||
      node.closest('[contenteditable=""]')
    ) {
      return true;
    }
  }

  const target = event.target;
  if (target instanceof ownerWindow.HTMLElement) {
    if (
      target.closest(".memex-editor-wrapper") ||
      target.isContentEditable ||
      isFormElement(target)
    ) {
      return true;
    }
  }

  return false;
}

export function isEventInsideTooltip(params: {
  event: Event;
  ownerWindow: Window["window"];
  tooltipContainer: HTMLElement | null;
}): boolean {
  const { event, ownerWindow, tooltipContainer } = params;
  const path = event.composedPath?.() ?? [];
  const target = event.target;

  const isInsideColorPicker = path.some(
    (node) =>
      node instanceof ownerWindow.Element &&
      node.getAttribute("data-overlay-id") === "highlight-color-picker",
  );
  if (isInsideColorPicker) {
    return true;
  }

  if (!tooltipContainer) {
    return false;
  }

  return (
    (target instanceof ownerWindow.Node && tooltipContainer.contains(target)) ||
    path.some(
      (node) =>
        node instanceof ownerWindow.Node && tooltipContainer?.contains(node),
    )
  );
}

export function isEventInsidePdfImageSelectionSurface(
  event: Event,
  selectionRange: Range | null,
): boolean {
  const path = event.composedPath?.() ?? [];

  return (
    path.some(
      (node) =>
        node instanceof Element &&
        (node.classList.contains("pdfManualImageLayer") ||
          node.classList.contains("pdfManualImageSelectionBox")),
    ) || isEventInsidePendingPdfImageSelectionRect(event, selectionRange)
  );
}

export function isEventInsidePdfTooltipContext(
  event: Event,
  selectionRange: Range | null,
): boolean {
  const context = selectionRange?.commonAncestorContainer;
  if (!(context instanceof Element)) {
    return false;
  }

  const path = event.composedPath?.() ?? [];
  const target = event.target;
  return (
    (target instanceof Node && context.contains(target)) ||
    path.some(
      (node) =>
        node instanceof Node && (node === context || context.contains(node)),
    )
  );
}

function isEventInsidePendingPdfImageSelectionRect(
  event: Event,
  selectionRange: Range | null,
): boolean {
  const rect = selectionRange?.getBoundingClientRect();
  const point = getClientPointFromEvent(event);
  if (!rect || !point) {
    return false;
  }

  const padding = PENDING_PDF_IMAGE_SELECTION_INTERACTION_PADDING_PX;
  return (
    point.x >= rect.left - padding &&
    point.x <= rect.right + padding &&
    point.y >= rect.top - padding &&
    point.y <= rect.bottom + padding
  );
}

export function isPendingPdfImageSelectionCreationGesture(
  pendingPdfImageSelectionStartedAt: number,
): boolean {
  return (
    Date.now() - pendingPdfImageSelectionStartedAt <
    PENDING_PDF_IMAGE_SELECTION_CREATION_GRACE_MS
  );
}
