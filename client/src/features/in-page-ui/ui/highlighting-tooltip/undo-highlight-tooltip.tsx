import {
  OverlayPortal,
  type useOverlay,
} from "@/features/core/ui/components/overlay";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { Button as ButtonComponent } from "@/features/core/ui/coss/button";
import type { CSSProperties, MouseEventHandler } from "react";
import { SelectionPortal } from "./selection-portal";

interface Props {
  undoOverlay: ReturnType<typeof useOverlay>;
  setUndoPopupElement: (element: HTMLDivElement | null) => void;
  stopUndoMouseDownPropagation: MouseEventHandler<HTMLDivElement>;
  undoTooltipFloatingStyles: CSSProperties | undefined;
  pendingDeleteCount: number;
  undoCountdown: number;
  onDeleteImmediately: () => void;
}

export const UndoHighlightTooltip = ({
  undoOverlay,
  setUndoPopupElement,
  stopUndoMouseDownPropagation,
  undoTooltipFloatingStyles,
  pendingDeleteCount,
  undoCountdown,
  onDeleteImmediately,
}: Props) => (
  <OverlayPortal overlay={undoOverlay} portal={SelectionPortal}>
    <div
      role="presentation"
      className="pointer-events-auto w-max rounded-xl bg-card"
      ref={setUndoPopupElement}
      style={{
        ...undoOverlay.themeStyle,
        ...undoTooltipFloatingStyles,
        zIndex: undoOverlay.zIndex,
      }}
      onMouseDown={stopUndoMouseDownPropagation}
    >
      <Alert role="status">
        <AlertDescription>{`Undo ${pendingDeleteCount} highlight${pendingDeleteCount > 1 ? "s" : ""} (${undoCountdown}s)`}</AlertDescription>
        <ButtonComponent onClick={onDeleteImmediately} variant="ghost">
          {"Delete immediately"}
        </ButtonComponent>
      </Alert>
    </div>
  </OverlayPortal>
);
