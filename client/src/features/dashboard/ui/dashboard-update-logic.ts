import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";
import type { AppUpdateServiceInterface } from "../services/types";

interface DashboardUpdateLogicInputs {
  /** Resolves once the initial dashboard search settles; checkForUpdate waits for it. */
  whenReady?: () => Promise<void>;
}

export interface DashboardUpdateLogicDependencies {
  errorHandling: ErrorHandlingBackgroundRemoteInterface;
  services: { appUpdate: AppUpdateServiceInterface };
  initialInputs?: DashboardUpdateLogicInputs;
}

export interface DashboardUpdateLogicState {
  isUpdateAvailable: boolean;
  checkState: TaskState;
  checkError: string | null;
  updateState: TaskState;
  updateError: string | null;
}

export class DashboardUpdateLogic extends Logic<
  DashboardUpdateLogicDependencies,
  DashboardUpdateLogicState
> {
  constructor(deps: DashboardUpdateLogicDependencies) {
    super({
      deps,
      initialState: {
        isUpdateAvailable: false,
        checkState: "pristine",
        checkError: null,
        updateState: "pristine",
        updateError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    // An app resumed from the background keeps its page, so check again.
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.registerCleanup(() =>
      document.removeEventListener("visibilitychange", this.onVisibilityChange),
    );
    void this.checkForUpdate(this.currentInputs?.whenReady);
  }

  private onVisibilityChange = () => {
    if (
      !this.state.isUpdateAvailable &&
      document.visibilityState === "visible"
    ) {
      void this.checkForUpdate();
    }
  };

  private checkForUpdate(whenReady?: () => Promise<void>): Promise<void> {
    const signal = this.signal;
    return this.executeTask("check", () =>
      Effect.gen({ self: this }, function* () {
        if (whenReady) {
          yield* Effect.tryPromise({
            try: () => whenReady(),
            catch: (error) => error,
          });
        }
        if (
          this.state.isUpdateAvailable ||
          document.visibilityState !== "visible"
        )
          return;
        const isUpdateAvailable = yield* Effect.tryPromise({
          try: () => this.deps.services.appUpdate.isUpdateAvailable(signal),
          catch: (error) => error,
        });
        if (!signal.aborted) this.setState({ isUpdateAvailable });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (!signal.aborted)
              this.captureError(
                error,
                "Failed to check for a dashboard update",
              );
          }),
        ),
      ),
    );
  }

  update = (): Promise<void> => {
    const { appUpdate } = this.deps.services;
    return this.executeTask("update", () =>
      Effect.gen(function* () {
        // Verify connectivity before giving up the running page.
        yield* Effect.tryPromise({
          try: () => appUpdate.isUpdateAvailable(),
          catch: (error) => error,
        });
        yield* Effect.tryPromise({
          try: () => appUpdate.reload(),
          catch: (error) => error,
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.captureError(error, "Failed to update the dashboard"),
          ),
        ),
        // Rule W: the user's reload must finish even after the button closes.
        Effect.uninterruptible,
      ),
    );
  };

  private captureError(error: unknown, context: string): void {
    this.deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }
}
