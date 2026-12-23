import { Button } from "@/features/core/ui/coss/button";
import { Card } from "@/features/core/ui/coss/card";
import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import type { FC } from "react";
import { useLogic } from "@/features/core/logic/use-logic";
import { DraggableOverlayLogic } from "./draggable-overlay-logic";

export const PausedReminderOverlayCard: FC<{
  onFinish: () => void;
  onContinue: () => void;
  isFinishing: boolean;
  finishError: string | null;
}> = ({ onFinish, onContinue, isFinishing, finishError }) => {
  const { logic: dragLogic, state: dragState } = useLogic({
    LogicClass: DraggableOverlayLogic,
    deps: { browserWindow: typeof window === "undefined" ? null : window },
  });

  return (
    <Card
      className="fixed right-5 bottom-19 w-80 z-10003 flex flex-col"
      onMouseDown={dragLogic.handleMouseDown}
      style={{
        maxWidth: "calc(100vw - 40px)",
        transform: `translate(${dragState.offsetX}px, ${-dragState.offsetY}px)`,
      }}
    >
      <span className="text-xs text-muted-foreground">Onboarding paused</span>
      <h4 className="m-0">Your Memex setup is still waiting</h4>
      <p className="m-0">
        Finish onboarding to unlock every feature and pick up right where you
        left off.
      </p>
      {finishError && (
        <Alert variant="error">
          <AlertDescription>{finishError}</AlertDescription>
        </Alert>
      )}
      <div
        className="flex items-center justify-end gap-2 self-end"
        data-drag-exclude="true"
      >
        <Button
          variant="outline"
          size="sm"
          loading={isFinishing}
          onClick={onFinish}
        >
          {"Finish"}
        </Button>
        <Button variant="default" size="sm" onClick={onContinue}>
          {"Continue"}
        </Button>
      </div>
    </Card>
  );
};
