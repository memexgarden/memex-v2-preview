import type { DragMode, FrameRect, PageFrameSize } from "./animator-types";
import { clampFrame, clampPageFrameSize } from "./animator-utils";

export type DragState = {
  mode: DragMode;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startFrame: FrameRect;
};

export type PageFrameDragState = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startSize: PageFrameSize;
};

export type PointerDragEvent = {
  pointerId: number;
  clientX: number;
  clientY: number;
  preventDefault: () => void;
  currentTarget: { setPointerCapture: (pointerId: number) => void };
};

/** The export frame after the pointer moved, in percent of the surface. */
export function getDraggedFrame({
  dragState,
  event,
  surface,
}: {
  dragState: DragState;
  event: PointerDragEvent;
  surface: HTMLElement;
}): FrameRect {
  const surfaceRect = surface.getBoundingClientRect();
  const deltaXPercent =
    ((event.clientX - dragState.startClientX) / surfaceRect.width) * 100;
  const deltaYPercent =
    ((event.clientY - dragState.startClientY) / surfaceRect.height) * 100;
  return clampFrame(
    dragState.mode === "move"
      ? {
          ...dragState.startFrame,
          x: dragState.startFrame.x + deltaXPercent,
          y: dragState.startFrame.y + deltaYPercent,
        }
      : {
          ...dragState.startFrame,
          width: dragState.startFrame.width + deltaXPercent,
          height: dragState.startFrame.height + deltaYPercent,
        },
  );
}

/** The page frame size after the pointer moved, in percent of the surface. */
export function getResizedPageFrame({
  dragState,
  event,
  surface,
}: {
  dragState: PageFrameDragState;
  event: PointerDragEvent;
  surface: HTMLElement;
}): PageFrameSize {
  const surfaceRect = surface.getBoundingClientRect();
  return clampPageFrameSize({
    width:
      dragState.startSize.width +
      ((event.clientX - dragState.startClientX) / surfaceRect.width) * 100,
    height:
      dragState.startSize.height +
      ((event.clientY - dragState.startClientY) / surfaceRect.height) * 100,
  });
}
