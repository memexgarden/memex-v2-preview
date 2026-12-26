import type { FC } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useLogic } from "@/features/core/logic/use-logic";
import { SharedInviteStatus } from "./shared-invite-status";
import { SharedResourceInvitePageLogic } from "./shared-resource-invite-page-logic";
export const SharedResourceInvitePage: FC<{
  inviteId: string;
}> = ({ inviteId }) => {
  const context = useUIContext();
  const navigate = useNavigate();
  const location = useLocation();
  const { state } = useLogic({
    LogicClass: SharedResourceInvitePageLogic,
    deps: { errorHandling: context.bgModules.errorHandling },
    inputs: {
      inviteId,
      searchString: location.search,
      search: context.bgModules.search,
      navigate,
    },
  });
  return <SharedInviteStatus errorMessage={state.errorMessage} />;
};
