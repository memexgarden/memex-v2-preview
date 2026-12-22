import type { FC, PointerEvent, ReactNode } from "react";
import { Button } from "@/features/core/ui/coss/button";
import { HandIcon, MaximizeIcon, SmartphoneIcon } from "@/features/icons/ui";
import type { DragMode, FrameRect, PageFrameSize } from "./animator-types";

export const PageFrame: FC<{
  children: ReactNode;
  size: PageFrameSize;
  onSetMobileSize: () => void;
  onStartResize: (event: PointerEvent) => void;
  onResize: (event: PointerEvent) => void;
  onStopResize: (event: PointerEvent) => void;
}> = ({
  children,
  onResize,
  onSetMobileSize,
  onStartResize,
  onStopResize,
  size,
}) => (
  <div
    className="absolute top-0 left-0 min-h-70 min-w-80"
    style={{
      width: String(size.width) + "%",
      height: String(size.height) + "%",
    }}
  >
    {
      <>
        {children}
        <Button
          type={"button"}
          onClick={(event) => {
            event.stopPropagation();
            onSetMobileSize();
          }}
          className="pointer-events-auto absolute right-10 bottom-2 z-5 touch-manipulation"
          aria-label={"Set website page frame to mobile video width"}
          variant={"secondary"}
          size="icon-xs"
        >
          <SmartphoneIcon className="shrink-0" />
        </Button>
        <Button
          type={"button"}
          onPointerDown={(event) => {
            event.stopPropagation();
            onStartResize(event);
          }}
          onPointerMove={onResize}
          onPointerUp={onStopResize}
          onPointerCancel={onStopResize}
          className="pointer-events-auto absolute right-2 bottom-2 z-5 cursor-nwse-resize touch-none"
          aria-label={"Resize website page frame"}
          variant={"secondary"}
          size="icon-xs"
        >
          <MaximizeIcon className="shrink-0" />
        </Button>
      </>
    }
  </div>
);

export const CropFrame: FC<{
  frame: FrameRect;
  isReady: boolean;
  onStartDrag: (event: PointerEvent, mode: DragMode) => void;
  onMove: (event: PointerEvent) => void;
  onStopDrag: (event: PointerEvent) => void;
}> = ({ frame, isReady, onMove, onStartDrag, onStopDrag }) => (
  <div
    role={"group"}
    aria-label={"Selected export frame"}
    className="pointer-events-none absolute z-4 flex touch-none items-start justify-start"
    style={{
      left: String(frame.x) + "%",
      top: String(frame.y) + "%",
      width: String(frame.width) + "%",
      height: String(frame.height) + "%",
    }}
  >
    {
      <>
        <span className="pointer-events-none absolute -top-8.5 left-2 rounded-sm bg-background px-2 py-1 text-xs font-semibold text-foreground">
          {<>Export frame</>}
        </span>
        <Button
          type={"button"}
          onPointerDown={(event) => {
            event.stopPropagation();
            onStartDrag(event, "move");
          }}
          onPointerMove={onMove}
          onPointerUp={onStopDrag}
          onPointerCancel={onStopDrag}
          className="pointer-events-auto absolute -top-4 left-1/2 -translate-x-1/2 cursor-grab touch-none active:cursor-grabbing"
          aria-label={"Move export frame"}
          variant={"secondary"}
          size="icon-xs"
        >
          <HandIcon className="shrink-0" />
        </Button>
        <Button
          type={"button"}
          onPointerDown={(event) => {
            event.stopPropagation();
            onStartDrag(event, "resize");
          }}
          onPointerMove={onMove}
          onPointerUp={onStopDrag}
          onPointerCancel={onStopDrag}
          className="pointer-events-auto absolute -right-3 -bottom-3 cursor-nwse-resize touch-none"
          aria-label={"Resize export frame"}
          variant={"secondary"}
          size="icon-xs"
        >
          <MaximizeIcon className="shrink-0" />
        </Button>
      </>
    }
  </div>
);
