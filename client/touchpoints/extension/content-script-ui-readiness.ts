import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import type { InPageStandbyHandoff } from "@/features/in-page-ui/types";

/**
 * Tells the standby when the in-page UI handles its events: the sidebar
 * listens and the open page loaded. Returns the handler for the sidebar, which
 * calls it each time it starts to listen.
 */
export function followUiReadiness(
  globalLogic: Pick<
    ContentScriptGlobalUILogic,
    "events" | "state" | "subscribe"
  >,
  standby: Pick<InPageStandbyHandoff, "handleUiReady">,
): () => void {
  let doesSidebarListen = false;
  const check = () => {
    const { loadState, csLoadState } = globalLogic.state;
    if (
      !doesSidebarListen ||
      loadState !== "success" ||
      (csLoadState !== "success" && csLoadState !== "error")
    ) {
      return;
    }
    unsubscribe();
    // The other parts of the UI start to listen in the same task.
    setTimeout(() => standby.handleUiReady(globalLogic.events));
  };
  const unsubscribe = globalLogic.subscribe(check);
  return () => {
    // The sidebar stops listening while the account loads.
    doesSidebarListen = globalLogic.state.loadState === "success";
    check();
  };
}
