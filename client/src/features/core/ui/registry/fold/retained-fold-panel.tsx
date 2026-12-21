import type { ReactElement, ReactNode } from "react";
import { cn } from "../../coss/lib/utils.js";
import { useLogic } from "../../../logic/use-logic.js";
import { RetainedFoldPanelLogic } from "./retained-fold-panel-logic.js";
import {
  Collapsible,
  CollapsiblePrimitive,
  CollapsibleTrigger,
} from "../../coss/collapsible.js";

// A hidden panel would report a width of zero to the charts inside it.
export function RetainedFoldPanel({
  open,
  trigger,
  onOpenChange,
  className,
  children,
}: {
  open: boolean;
  trigger?: ReactElement;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  const { state } = useLogic({
    LogicClass: RetainedFoldPanelLogic,
    deps: {},
    inputs: { open },
  });
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className={className}>
      {trigger && <CollapsibleTrigger render={trigger} />}
      <CollapsiblePrimitive.Panel
        keepMounted
        hidden={false}
        inert={!open}
        className={open ? "h-auto overflow-visible" : "h-0 overflow-clip"}
      >
        {(open || state.hasOpened) && (
          <div
            className={cn(
              "min-w-0",
              open
                ? "motion-safe:animate-in motion-safe:fade-in-75 motion-safe:slide-in-from-top-1 motion-safe:duration-150 motion-safe:ease-out"
                : "invisible",
            )}
          >
            {children}
          </div>
        )}
      </CollapsiblePrimitive.Panel>
    </Collapsible>
  );
}
