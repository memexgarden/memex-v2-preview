import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { DrawingSelectorEntity } from "@app/common/features/page-interactions/types";
import type { HighlightElement } from "./highlighter";
import type { DrawingMoveHandler } from "../services/types";
import { getMovedDrawingSelector } from "./geometry";
import type { PDFPageView } from "./pdfjs-types";

const DRAWING_TOUCH_LONG_PRESS_MS = 450;
const DRAWING_DRAG_MOVE_THRESHOLD_PX = 8;

/** Let the user drag a drawing over its PDF page, and save the new position. */
export function bindDrawingDragHandlers(params: {
  logger: Pick<LoggerServiceInterface, "error">;
  highlightEl: HighlightElement;
  pageView: PDFPageView;
  selector: DrawingSelectorEntity;
  onDrawingMove?: DrawingMoveHandler;
  onDrawingDragStart?: (selector: DrawingSelectorEntity) => void;
  onPostClick?: () => void;
}) {
  if (
    !params.onDrawingMove ||
    params.highlightEl.hasAttribute("data-drawing-drag-bound")
  ) {
    return;
  }

  let currentSelector = params.selector;
  let openMoves = 0;
  let saved = { selector: currentSelector, left: 0, top: 0 };
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let dragState: {
    active: boolean;
    canceled: boolean;
    moved: boolean;
    maxLeft: number;
    maxTop: number;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startLeft: number;
    startTop: number;
    didNotifyDragStart: boolean;
  } | null = null;

  const clearLongPressTimer = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  };
  const readPixelValue = (value: string) => {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), max);
  const activateDrag = () => {
    if (!dragState || dragState.canceled) {
      return;
    }
    dragState.active = true;
    params.highlightEl.style.cursor = "grabbing";
  };
  const releasePointerCapture = (pointerId: number) => {
    if (params.highlightEl.hasPointerCapture?.(pointerId)) {
      params.highlightEl.releasePointerCapture(pointerId);
    }
  };

  const showSavedPlace = () => {
    currentSelector = saved.selector;
    params.highlightEl.style.left = `${saved.left}px`;
    params.highlightEl.style.top = `${saved.top}px`;
    if (dragState) {
      dragState.startLeft = saved.left;
      dragState.startTop = saved.top;
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }

    const pageRect = params.pageView.div.getBoundingClientRect();
    const highlightRect = params.highlightEl.getBoundingClientRect();
    const startLeft = readPixelValue(params.highlightEl.style.left);
    const startTop = readPixelValue(params.highlightEl.style.top);

    dragState = {
      active: event.pointerType !== "touch",
      canceled: false,
      moved: false,
      maxLeft: Math.max(0, pageRect.width - highlightRect.width),
      maxTop: Math.max(0, pageRect.height - highlightRect.height),
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startLeft,
      startTop,
      didNotifyDragStart: false,
    };

    params.highlightEl.setPointerCapture?.(event.pointerId);
    event.stopPropagation();

    if (event.pointerType === "touch") {
      longPressTimer = setTimeout(activateDrag, DRAWING_TOUCH_LONG_PRESS_MS);
    } else {
      activateDrag();
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }

    const deltaX = event.clientX - dragState.startClientX;
    const deltaY = event.clientY - dragState.startClientY;
    const distance = Math.hypot(deltaX, deltaY);

    if (!dragState.active) {
      if (distance > DRAWING_DRAG_MOVE_THRESHOLD_PX) {
        dragState.canceled = true;
        clearLongPressTimer();
        releasePointerCapture(event.pointerId);
      }
      return;
    }

    if (distance > 0) {
      dragState.moved = true;
      if (!dragState.didNotifyDragStart) {
        dragState.didNotifyDragStart = true;
        params.onDrawingDragStart?.(currentSelector);
      }
    }
    event.preventDefault();
    event.stopPropagation();

    params.highlightEl.style.left = `${clamp(
      dragState.startLeft + deltaX,
      0,
      dragState.maxLeft,
    )}px`;
    params.highlightEl.style.top = `${clamp(
      dragState.startTop + deltaY,
      0,
      dragState.maxTop,
    )}px`;
  };

  const onPointerEnd = async (event: PointerEvent) => {
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return;
    }

    const completedDragState = dragState;
    dragState = null;
    clearLongPressTimer();
    releasePointerCapture(event.pointerId);
    params.highlightEl.style.cursor = "grab";

    if (!completedDragState.active || !completedDragState.moved) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (event.type === "pointercancel") {
      params.highlightEl.style.left = `${completedDragState.startLeft}px`;
      params.highlightEl.style.top = `${completedDragState.startTop}px`;
      return;
    }
    params.highlightEl.dataset.memexSuppressNextClick = "true";

    const actualDeltaX =
      readPixelValue(params.highlightEl.style.left) -
      completedDragState.startLeft;
    const actualDeltaY =
      readPixelValue(params.highlightEl.style.top) -
      completedDragState.startTop;

    if (Math.abs(actualDeltaX) < 0.5 && Math.abs(actualDeltaY) < 0.5) {
      return;
    }

    if (openMoves === 0) {
      saved = {
        selector: currentSelector,
        left: completedDragState.startLeft,
        top: completedDragState.startTop,
      };
    }
    try {
      const [basePdfX, basePdfY] = params.pageView.viewport.convertToPdfPoint(
        0,
        0,
      );
      const [movedPdfX, movedPdfY] = params.pageView.viewport.convertToPdfPoint(
        actualDeltaX,
        actualDeltaY,
      );
      const updatedSelector = getMovedDrawingSelector({
        selector: currentSelector,
        deltaPdfX: movedPdfX - basePdfX,
        deltaPdfY: movedPdfY - basePdfY,
      });
      const left = readPixelValue(params.highlightEl.style.left);
      const top = readPixelValue(params.highlightEl.style.top);
      // The next drag can start before this save ends.
      currentSelector = updatedSelector;
      openMoves += 1;
      try {
        await params.onDrawingMove?.(updatedSelector);
      } finally {
        openMoves -= 1;
      }
      saved = { selector: updatedSelector, left, top };
      params.onPostClick?.();
    } catch (error) {
      params.logger.error("Failed to move drawing selector", {
        selectorId: currentSelector.id,
        error,
      });
      showSavedPlace();
    }
  };

  params.highlightEl.style.cursor = "grab";
  params.highlightEl.style.touchAction = "none";
  params.highlightEl.style.userSelect = "none";
  params.highlightEl.addEventListener("pointerdown", onPointerDown);
  params.highlightEl.addEventListener("pointermove", onPointerMove);
  params.highlightEl.addEventListener("pointerup", onPointerEnd);
  params.highlightEl.addEventListener("pointercancel", onPointerEnd);
  params.highlightEl.setAttribute("data-drawing-drag-bound", "true");
}
