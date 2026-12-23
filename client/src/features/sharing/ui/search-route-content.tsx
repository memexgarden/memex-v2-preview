import type { ComponentType, FC, ReactNode } from "react";
import { MessagePanel } from "@/features/core/ui/registry/message-panel/message-panel";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { useLogic } from "@/features/core/logic/use-logic";
import type { Props as DashboardProps } from "@/features/dashboard/types";
import { SearchRouteLogic } from "./search-route-logic";

export const SearchRouteContent: FC<{
  context: OptionsContextType;
  Dashboard: ComponentType<DashboardProps>;
  SharedResourcePage: ComponentType<{
    Dashboard: ComponentType<DashboardProps>;
    sharedResourceId: string;
  }>;
  loadingFallback: ReactNode;
  inviteToken?: string;
}> = ({
  context,
  Dashboard,
  SharedResourcePage,
  loadingFallback,
  inviteToken,
}) => {
  const { state: searchRouteState } = useLogic({
    LogicClass: SearchRouteLogic,
    deps: {
      inviteToken,
      search: context.bgModules.search,
      errorHandling: context.bgModules.errorHandling,
    },
  });
  const { sharedResourceId, resolveState } = searchRouteState;
  const isResolving = resolveState === "pristine" || resolveState === "running";
  if (isResolving) {
    return loadingFallback;
  }
  if (resolveState === "error") {
    return (
      <MessagePanel
        title="Could not open this shared search"
        subtitle={searchRouteState.resolveError}
      />
    );
  }
  if (sharedResourceId) {
    return (
      <SharedResourcePage
        Dashboard={Dashboard}
        sharedResourceId={sharedResourceId}
      />
    );
  }
  return <Dashboard {...context} initialRoute={"search"} />;
};
