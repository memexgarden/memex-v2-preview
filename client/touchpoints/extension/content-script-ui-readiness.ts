import { Effect } from "effect";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import type { InPageStandbyHandoff } from "@/features/in-page-ui/types";

/** Counts from the end of the loads, when only the first render is left. */
const UI_READY_TIMEOUT = "10 seconds";

/**
 * Tells the standby when the in-page UI handles its events: the sidebar
 * listens and the open page loaded.
 */
export function followUiReadiness(
  globalLogic: Pick<
    ContentScriptGlobalUILogic,
    "events" | "state" | "subscribe"
  >,
  standby: Pick<InPageStandbyHandoff, "handleUiReady">,
) {
  const ready = Promise.withResolvers<void>();
  let doesSidebarListen = false;
  const check = () => {
    const { loadState, csLoadState } = globalLogic.state;
    // After a failed account load the sidebar stays silent and the UI shows
    // the error, so the actions do not wait for it.
    const isAccountSettled =
      loadState === "error" || (loadState === "success" && doesSidebarListen);
    if (
      !isAccountSettled ||
      (csLoadState !== "success" && csLoadState !== "error")
    ) {
      return;
    }
    unsubscribe();
    // The other parts of the UI start to listen in the same task.
    setTimeout(() => {
      standby.handleUiReady(globalLogic.events);
      ready.resolve();
    });
  };
  const unsubscribe = globalLogic.subscribe(check);
  return {
    /** The sidebar calls it each time it starts to listen. */
    handleSidebarReady: () => {
      // The sidebar stops listening while the account loads.
      doesSidebarListen = globalLogic.state.loadState === "success";
      check();
    },
    /** Fails when the UI never listens, as after a crash of its first render. */
    waitUntilReady: Effect.promise(() => ready.promise).pipe(
      Effect.timeoutOrElse({
        duration: UI_READY_TIMEOUT,
        orElse: () =>
          Effect.fail(new Error("The in-page UI did not start to listen")),
      }),
    ),
  };
}
