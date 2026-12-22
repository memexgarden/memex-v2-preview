import { OverlayHoverBoundaryContext } from "@/features/core/ui/components/overlay/context";
import { useLogic } from "@/features/core/logic/use-logic";
import { ContextSidebarHoverBoundaryLogic } from "./context-sidebar-hover-boundary-logic";

export const ContextSidebarHoverBoundaryContext = OverlayHoverBoundaryContext;

export function useContextSidebarHoverBoundaryRegistry() {
  const { logic } = useLogic({
    LogicClass: ContextSidebarHoverBoundaryLogic,
    deps: {},
  });

  return {
    contextValue: logic.contextValue,
    containsHoverBoundaryTarget: logic.containsHoverBoundaryTarget,
  };
}
