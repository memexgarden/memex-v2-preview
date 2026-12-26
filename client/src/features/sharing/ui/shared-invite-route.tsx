import type { FC } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useLogic } from "@/features/core/logic/use-logic";
import {
  SharedInviteRouteLogic,
  type SharedInviteRouteLogicProps,
} from "./shared-invite-route-logic";
import { SharedInviteStatus } from "./shared-invite-status";
export const SharedInviteRoute: FC<
  Pick<SharedInviteRouteLogicProps, "buildAuthRedirectPath">
> = ({ buildAuthRedirectPath }) => {
  const context = useUIContext();
  const location = useLocation();
  const navigate = useNavigate();
  const key = new URLSearchParams(location.search).get("key")?.trim() ?? "";
  const { state } = useLogic({
    LogicClass: SharedInviteRouteLogic,
    deps: {
      auth: context.bgModules.auth,
      errorHandling: context.bgModules.errorHandling,
    },
    inputs: {
      key,
      pathname: location.pathname,
      searchString: location.search,
      search: context.bgModules.search,
      navigate,
      buildAuthRedirectPath,
    },
  });
  return <SharedInviteStatus errorMessage={state.errorMessage} />;
};
