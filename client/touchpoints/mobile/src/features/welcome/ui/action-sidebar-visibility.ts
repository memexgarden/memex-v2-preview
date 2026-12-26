import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { setMobileActionSidebarVisible } from "./welcome-screen-state-updates";

export const loadMobileActionSidebarVisibility = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "getSignal" | "sidebar"
  >,
): (() => void) => {
  const signal = deps.getSignal();
  const requestSignal = deps.sidebar.sidebarVisibilityRequest.start();
  // Storage can still have the choice before this one.
  const unsaved = deps.sidebar.unsavedVisibility;
  const { welcome } = deps.getInputs().background;
  deps.setState({
    loadSidebarVisibilityState: "running",
    loadSidebarVisibilityError: null,
  });
  void runTask({
    name: "loadMobileActionSidebarVisibility",
    signal: requestSignal,
    deps,
    task: () =>
      Effect.gen(function* () {
        const stored = yield* Effect.tryPromise({
          try: () => welcome.getMobileActionSidebarVisibility(),
          catch: (error) => error,
        });
        if (signal.aborted || requestSignal.aborted) {
          return;
        }
        const isVisible =
          (deps.sidebar.unsavedVisibility ?? unsaved)?.isVisible ?? stored;
        if (isVisible != null) {
          setMobileActionSidebarVisible(deps, isVisible);
        }
        deps.setState({ loadSidebarVisibilityState: "success" });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted || requestSignal.aborted) return;
            deps.services.errorHandling.captureError(error, {
              context: "Failed to load mobile action sidebar visibility",
              errorClass: "yellow",
            });
            deps.setState({
              loadSidebarVisibilityState: "error",
              loadSidebarVisibilityError:
                error instanceof Error ? error.message : String(error),
            });
          }),
        ),
      ),
  });
  return () => {
    deps.sidebar.sidebarVisibilityRequest.cancel();
  };
};

export const updateMobileActionSidebarVisibility = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "runTask"
    | "sidebar"
  >,
  isVisible: boolean,
) => {
  // A closed screen starts no save, so a late message must not wait for one.
  if (deps.getSignal().aborted) return;
  if (deps.getState().loadSidebarVisibilityState === "running") {
    // A read that ends later must not replace this choice.
    deps.sidebar.sidebarVisibilityRequest.cancel();
    deps.setState({ loadSidebarVisibilityState: "success" });
  }
  setMobileActionSidebarVisible(deps, isVisible);
  // Restart resets the task state, but the pending writer still saves the next choice.
  const saving = deps.sidebar.unsavedVisibility !== null;
  deps.sidebar.unsavedVisibility = { isVisible };
  if (saving) return;
  const reportFailure = (error: unknown) =>
    Effect.sync(() =>
      deps.services.errorHandling.captureError(error, {
        context: "Failed to save mobile action sidebar visibility",
        errorClass: "yellow",
      }),
    );
  void deps.runTask("saveSidebarVisibility", () =>
    // Rule W: the accepted write and its failure report finish after teardown.
    Effect.uninterruptible(saveLatestVisibility(deps, reportFailure)),
  );
};

/** Saves one choice at a time, until the latest one is saved. */
const saveLatestVisibility = (
  deps: Pick<WelcomeScreenContext, "getInputs" | "sidebar">,
  reportFailure: (error: unknown) => Effect.Effect<void>,
): Effect.Effect<void, unknown> =>
  Effect.suspend(() => {
    const choice = deps.sidebar.unsavedVisibility;
    if (choice === null) return Effect.void;
    return Effect.tryPromise({
      try: () =>
        deps
          .getInputs()
          .background.welcome.setMobileActionSidebarVisibility(
            choice.isVisible,
          ),
      catch: (error) => error,
    }).pipe(
      Effect.tapError(reportFailure),
      Effect.exit,
      Effect.flatMap((saved) => {
        if (deps.sidebar.unsavedVisibility !== choice) {
          return saveLatestVisibility(deps, reportFailure);
        }
        deps.sidebar.unsavedVisibility = null;
        return saved;
      }),
    );
  });
