import { Alert, AlertDescription } from "@/features/core/ui/coss/alert";
import { useEffect, type FC, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE } from "@/features/mobile-browser/ui/mobile-browser-messages";
import { SupportChatUnavailableNotification } from "@/features/help/ui/support-chat-unavailable-notification";
import { normalizeTwitterBotDashboardTid } from "@/features/twitter-bot/utils/dashboard-viewer";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  WebAppInnerLogic,
  type WebAppInnerLogicInputs,
} from "./web-app-inner-logic";
import { getWebAppInnerBootState } from "./web-app-boot-state";

export const WebAppInner: FC<{
  context: OptionsContextType;
  /** Shown in place of the full-page loader while the app loads its user. */
  blockingLoader?: ReactNode;
  setBlockingLoaderVisible?: unknown;
  skipAuthBootGate?: boolean;
  renderBeforeLoad?: boolean;
  children: ReactNode;
}> = ({
  context,
  blockingLoader,
  children,
  skipAuthBootGate,
  renderBeforeLoad,
}) => {
  const { globalLogic } = useUIContext();
  const globalState = useLogicState(globalLogic);
  const user = globalState.user;
  const hasAuthSession = globalState.hasAuthSession;
  const loadState = globalState.loadState;
  const twitterBotDashboardViewer = globalState.twitterBotDashboardViewer;
  const location = useLocation();
  const navigate = useNavigate();
  const webAppInnerInputs: WebAppInnerLogicInputs = {
    auth: context.bgModules.auth,
    bgModules: context.bgModules,
    globalLogic,
    hasAuthSession,
    loadState,
    user,
    pathname: location.pathname,
    search: location.search,
    twitterBotDashboardTid: normalizeTwitterBotDashboardTid(location.search),
    twitterBotDashboardViewer,
    navigate,
    renderBeforeLoad: renderBeforeLoad === true,
    hasAccountLeft: globalState.accountChangeCount > 0,
  };
  const { state: webAppInnerState } = useLogic({
    LogicClass: WebAppInnerLogic,
    deps: {},
    inputs: webAppInnerInputs,
  });
  const bootState = getWebAppInnerBootState(
    webAppInnerInputs,
    webAppInnerState,
  );
  // Effect: posts the current URL and back state to the React Native web view
  // bridge, so the native shell's navigation controls follow the route.
  useEffect(() => {
    const bridge = (
      window as Window & {
        ReactNativeWebView?: {
          postMessage?: (message: string) => void;
        };
      }
    ).ReactNativeWebView;
    if (typeof bridge?.postMessage !== "function") {
      return;
    }
    const historyState = window.history.state as
      | {
          idx?: unknown;
        }
      | null
      | undefined;
    const routeUrl = `${window.location.origin}${location.pathname}${location.search}${location.hash}`;
    const navigationStatePayload = JSON.stringify({
      type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
      url: routeUrl,
      canGoBack: typeof historyState?.idx === "number" && historyState.idx > 0,
      canGoForward: false,
    });
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage is the React Native WebView bridge and takes a single string argument with no targetOrigin.
    bridge.postMessage(navigationStatePayload);
  }, [location.pathname, location.search, location.hash]);
  const appContent = (
    <>
      <SupportChatUnavailableNotification />
      {webAppInnerState.openPricingState === "error" && (
        <Alert variant="error">
          <AlertDescription>
            {webAppInnerState.openPricingError}
          </AlertDescription>
        </Alert>
      )}
      {webAppInnerState.twitterClaimNoticeError && (
        <Alert variant="error">
          <AlertDescription>
            Could not load the X account notice.
          </AlertDescription>
        </Alert>
      )}
      {children}
    </>
  );
  if (skipAuthBootGate) {
    return appContent;
  }
  if (bootState.redirectToAuth) {
    return (
      <Navigate
        to={bootState.authPath!}
        replace={true}
        state={webAppInnerInputs.hasAccountLeft ? null : { from: location }}
      />
    );
  }
  if (!bootState.renderChildren) {
    return bootState.showBlockingLoader
      ? (blockingLoader ?? <FullPageLoadingFallback />)
      : null;
  }
  return appContent;
};
