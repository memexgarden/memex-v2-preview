import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import { refreshDashboardAfterLinkSave } from "./main-web-view-navigation";
import { finishNativeShareSaveRequest } from "./native-share-save";

/** The link save queue: its auth, its events and its retries. */
export type LinkSaveQueueConnectionDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  "auth" | "child" | "main" | "runtime" | "save" | "share"
>;

export const connectSaveQueue = (deps: LinkSaveQueueConnectionDeps) => {
  const queue = deps.base.getInputs().background.linkSaveQueue;
  queue.configureAuth({
    getSession: () =>
      deps.base.globalLogic.plugins.auth.state.currentAuthSession,
    acceptRefresh: (previous, refreshed) => {
      if (
        deps.base.globalLogic.plugins.auth.state.currentAuthSession !== previous
      )
        return false;
      deps.base.globalLogic.plugins.auth.setNativeAuthSession(refreshed);
      return true;
    },
  });
  const sync = () => deps.base.setState({ linkSaveQueue: queue.getSnapshot() });
  sync();
  const unsubscribe = queue.subscribe((event) => {
    sync();
    const sharedSavePage = deps.base.getState().sharedSavePage;
    if (event.type === "sent" && sharedSavePage?.requestId === event.id) {
      deps.base.setState({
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
  deps: LinkSaveQueueConnectionDeps,
  id: string,
) => {
  await deps.base.getInputs().background.linkSaveQueue.retry(id);
};
