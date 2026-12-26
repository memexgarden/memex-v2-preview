import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { refreshDashboardAfterLinkSave } from "./main-web-view-navigation";
import { rejectNativeAuthSession } from "./auth-prompt";
import { finishNativeShareSaveRequest } from "./native-share-save";

export const connectSaveQueue = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "child"
    | "main"
    | "runtime"
    | "save"
    | "auth"
  >,
) => {
  const queue = deps.getInputs().background.linkSaveQueue;
  queue.configureAuth({
    getSession: () => deps.globalLogic.plugins.auth.state.currentAuthSession,
    acceptRefresh: (previous, refreshed) => {
      if (deps.globalLogic.plugins.auth.state.currentAuthSession !== previous)
        return false;
      deps.globalLogic.plugins.auth.setNativeAuthSession(refreshed);
      return true;
    },
    rejectSession: (session) => rejectNativeAuthSession(deps, session),
  });
  const sync = () => deps.setState({ linkSaveQueue: queue.getSnapshot() });
  sync();
  const unsubscribe = queue.subscribe((event) => {
    sync();
    const sharedSavePage = deps.getState().sharedSavePage;
    if (event.type === "sent" && sharedSavePage?.requestId === event.id) {
      deps.setState({
        sharedSavePage: {
          ...sharedSavePage,
          processingRequestId: event.processingRequestId,
        },
      });
      finishNativeShareSaveRequest(deps, { requestId: event.id });
    } else if (event.type === "sent") {
      delete deps.save.saveUrlRequests[event.id];
    }
    if (event.type === "sent") {
      deps.main.pendingDashboardRefreshAfterLinkSave = true;
      refreshDashboardAfterLinkSave(deps);
    }
  });
  return () => {
    unsubscribe();
    queue.configureAuth(null);
  };
};
export const retryQueuedSave = async (
  deps: Pick<WelcomeScreenContext, "getInputs">,
  id: string,
) => {
  await deps.getInputs().background.linkSaveQueue.retry(id);
};
