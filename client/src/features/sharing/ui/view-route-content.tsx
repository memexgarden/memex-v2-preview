import type { ComponentType, FC, ReactNode } from "react";
import { MessagePanel } from "@/features/core/ui/registry/message-panel/message-panel";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { useLogic } from "@/features/core/logic/use-logic";
import type { SharedLinkUrlTarget } from "@app/common/features/core/utils/content/shared-link-url";
import type { Props as DashboardProps } from "@/features/dashboard/types";
import { ViewRouteLogic } from "./view-route-logic";

export const ViewRouteContent: FC<{
  context: OptionsContextType;
  Dashboard: ComponentType<DashboardProps>;
  loadingFallback: ReactNode;
  target: Extract<
    SharedLinkUrlTarget,
    {
      kind: "view";
    }
  >;
}> = ({ context, Dashboard, loadingFallback, target }) => {
  const { state: viewRouteState } = useLogic({
    LogicClass: ViewRouteLogic,
    deps: {
      inviteToken: target.inviteToken,
      search: context.bgModules.search,
      errorHandling: context.bgModules.errorHandling,
    },
  });
  const { resolveInviteState } = viewRouteState;
  if (resolveInviteState === "pristine" || resolveInviteState === "running") {
    return loadingFallback;
  }
  if (resolveInviteState === "error") {
    return (
      <MessagePanel
        title="Could not open this shared view"
        subtitle={viewRouteState.resolveInviteError}
      />
    );
  }
  return (
    <Dashboard
      {...context}
      initialRoute={"search"}
      initialSelectedDashboardViewId={target.viewId}
    />
  );
};
