import type React from "react";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { BaseGlobalUILogicType } from "@/features/core/live/ui/types";
import { useLogic } from "@/features/core/logic/use-logic";
import { ErrorBoxLogic } from "./error-box-logic";

export interface Props {
  onListening?: (signal: AbortSignal) => void;
  /**
   * Opens support instead of the help desk, for runtimes without the
   * user's account (the mobile page helper).
   */
  onOpenHelpDesk?: () => void;
}

/**
 * Shows the error system's red errors as coss toasts. It renders nothing
 * itself; a `ResponsiveToastProvider` on the page shows the toasts.
 */
export const ErrorBox: React.FC<Props> = (props) => {
  const context = useUIContext<BaseGlobalUILogicType>();
  useLogic({
    LogicClass: ErrorBoxLogic,
    deps: {
      services: context.services,
      bgModules: context.bgModules,
      storage: context.storage,
      events: context.events,
    },
    inputs: {
      uiCapabilities: context.uiCapabilities,
      shadowRoot: context.shadowRoot,
      onListening: props.onListening,
      onOpenHelpDesk: props.onOpenHelpDesk,
      readHelpDeskToken: () =>
        context.globalLogic.state.user?.featurebaseJwtToken,
    },
  });
  return null;
};
