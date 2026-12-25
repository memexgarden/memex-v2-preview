import type { ComponentType, FC, ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import {
  buildSharedAskPath,
  getViewerToolModeForSharedLinkMode,
  type SharedLinkUrlTarget,
} from "@app/common/features/core/utils/content/shared-link-url";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { useLogic } from "@/features/core/logic/use-logic";
import { MessagePanel } from "@/features/core/ui/components/message-panel";
import { MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH } from "@/features/in-page-ui/ui/phone-shell/types";
import type { ViewerPageProps } from "./page";
import { ReadRouteLogic } from "./read-route-logic";
import { goBack } from "./viewer-back-navigation";

const loadImportUrlToLibrary = () => import("../utils/import-url-to-library");

export const ReadRouteContent: FC<{
  context: OptionsContextType;
  target: Extract<
    SharedLinkUrlTarget,
    {
      kind: "content" | "externalUrl";
    }
  >;
  onLastBack?: () => void;
  ContentViewerPage: ComponentType<Omit<ViewerPageProps, "pageBridgeRuntime">>;
  loadingFallback: ReactNode;
  hostQueryParams: readonly string[];
}> = ({
  context,
  target,
  onLastBack,
  ContentViewerPage,
  loadingFallback,
  hostQueryParams,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const globalState = useLogicState(context.globalLogic);
  const targetKind = target.kind;
  const readRouteInputs: ConstructorParameters<
    typeof ReadRouteLogic
  >[0]["initialInputs"] = {
    targetKind,
    targetContentId: target.kind === "content" ? target.contentId : undefined,
    targetUrl: target.kind === "externalUrl" ? target.url : undefined,
    targetMode: target.mode,
    targetInviteToken: target.inviteToken,
    targetSharedResourceId:
      target.kind === "content" ? target.sharedResourceId : undefined,
    pageInteractions: context.bgModules.pageInteractions,
    search: context.bgModules.search,
    currentUserId: globalState.user?.id,
    locationSearch: location.search,
    navigate,
  };
  const { logic: readRouteLogic, state: readRouteState } = useLogic({
    LogicClass: ReadRouteLogic,
    deps: {
      loadImportUrlToLibrary,
      hostQueryParams,
      errorHandling: context.bgModules.errorHandling,
    },
    inputs: readRouteInputs,
  });
  const { resolution, hasFailed, isRetrying } = readRouteState;
  if (hasFailed) {
    return (
      <MessagePanel
        title="Could not open this link"
        subtitle="Check your connection and try again."
        primaryAction={{
          // Not `loading`: it disables the button, which loses the focus.
          label: isRetrying ? "Trying again…" : "Try again",
          onClick: readRouteLogic.retry,
        }}
        secondaryAction={{
          label: "Back",
          onClick: () =>
            goBack(
              { navigate, onLastBack },
              (globalState.deviceInfo?.viewportWidth ?? window.innerWidth) <=
                MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH,
            ),
        }}
      >
        <span role="status" className="sr-only">
          {isRetrying ? "Trying again…" : null}
        </span>
      </MessagePanel>
    );
  }
  if (!resolution) {
    return loadingFallback;
  }
  if (resolution.kind === "ask") {
    return (
      <Navigate
        to={buildSharedAskPath({
          threadContentEntityId: resolution.threadContentEntityId,
        })}
        replace={true}
      />
    );
  }
  return (
    <ContentViewerPage
      context={context}
      onLastBack={onLastBack}
      routeContentId={resolution.contentId}
      routeUrl={resolution.url}
      routeSelectorId={resolution.selectorId}
      routeMode={resolution.mode}
      publicNoteId={resolution.publicNoteId}
      sharedPublicToken={resolution.inviteToken}
      sharedResourceId={resolution.sharedResourceId}
      isRouteUrlImportManaged={targetKind === "externalUrl"}
      sharedToolMode={
        getViewerToolModeForSharedLinkMode(resolution.mode) ?? undefined
      }
      onSavedContentEntityId={readRouteLogic.handleSavedContentEntityId}
    />
  );
};
