import { Effect, Result } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { setMobileActionSidebarVisible } from "./welcome-screen-state-updates";

/** Rule W: accepted preference writes and failure reports finish after teardown. */
const saveAfterTeardown = (
  deps: Pick<WelcomeScreenContext, "services">,
  save: () => Promise<void>,
  reportFailure: (error: unknown) => void,
): void => {
  void runTask({
    name: "updateMobileActionSidebarVisibility",
    deps,
    task: () =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const saved = yield* Effect.result(
            Effect.tryPromise({ try: save, catch: (error) => error }),
          );
          if (Result.isSuccess(saved)) return;
          yield* Effect.sync(() => reportFailure(saved.failure));
        }),
      ),
  });
};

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
  saveAfterTeardown(
    deps,
    () => welcome.setMobileActionSidebarVisibility(isVisible),
    (error) => {
      errorHandling.captureError(error, {
        context: "Failed to save mobile action sidebar visibility",
        errorClass: "yellow",
      });
    },
  );
};
