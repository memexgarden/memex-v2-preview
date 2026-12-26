import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
        const isVisible = yield* Effect.tryPromise({
          try: () => welcome.getMobileActionSidebarVisibility(),
          catch: (error) => error,
        });
        if (signal.aborted || requestSignal.aborted) {
          return;
        }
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

// The save can fail after its screen closes.
function reportSaveFailure(
  errorHandling: WelcomeScreenContext["services"]["errorHandling"],
  error: unknown,
) {
  errorHandling.captureError(error, {
    context: "Failed to save mobile action sidebar visibility",
    errorClass: "yellow",
  });
}

export const updateMobileActionSidebarVisibility = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState"
  >,
  isVisible: boolean,
) => {
  setMobileActionSidebarVisible(deps, isVisible);
  const { welcome } = deps.getInputs().background;
  const { errorHandling } = deps.services;
  // Rule W: the accepted write and its failure report finish after teardown.
  void runBoundaryEffect(
    Effect.tryPromise({
      try: () => welcome.setMobileActionSidebarVisibility(isVisible),
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => reportSaveFailure(errorHandling, error)),
      ),
    ),
  );
};
