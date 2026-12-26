import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { getMemexInstanceDisplayName } from "@app/common/features/core/utils/public-endpoints";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type {
  ErrorHandlingServiceInterface,
  ErrorClass,
} from "@app/common/features/error-handling/services/types";
import type { MobileInstanceBootFailure } from "~/features/core/types";

export interface MobileInstanceRecoveryState {
  retryState: TaskState;
  retryError: string | null;
  returnToDefaultInstanceState: TaskState;
  returnToDefaultInstanceError: string | null;
}

export interface MobileInstanceRecoveryDeps {
  failure: MobileInstanceBootFailure;
}

/** Names the instance on the way-back action: "Memex Cloud" or its bare host. */
export const formatMobileInstanceHost = getMemexInstanceDisplayName;

export const resolveMobileInstanceRecoveryColorTheme = (
  failure: MobileInstanceBootFailure,
  systemColorScheme: string | null | undefined,
): "light" | "dark" => {
  const preference = failure.preloadedTheme?.colorThemePreference;
  if (preference === "light" || preference === "dark") return preference;
  return systemColorScheme === "dark" ? "dark" : "light";
};

// Recovery can close before native work settles. Reporting only needs the service.
function reportRecoveryFailure(
  errorHandling: ErrorHandlingServiceInterface,
  options: { context: string; errorClass: ErrorClass },
) {
  return (error: unknown) =>
    Effect.sync(() => errorHandling.captureError(error, options));
}

/** Startup setup failed: retry the chosen instance or return to the default deployment. Both reload the app on success. */
export class InstanceRecoveryLogic extends Logic<
  MobileInstanceRecoveryDeps,
  MobileInstanceRecoveryState
> {
  constructor(deps: MobileInstanceRecoveryDeps) {
    super({
      deps,
      initialState: {
        retryState: "pristine",
        retryError: null,
        returnToDefaultInstanceState: "pristine",
        returnToDefaultInstanceError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    // Nothing else hides the splash screen while the app shell is not mounted.
    const { mobileSystemUI, errorHandling } = this.deps.failure.services;
    void runBoundaryEffect(
      Effect.tryPromise({
        try: () => mobileSystemUI.hideSplash(),
        catch: (error) => error,
      }).pipe(
        Effect.catch(
          reportRecoveryFailure(errorHandling, {
            context: "Failed to hide the splash screen for instance recovery",
            errorClass: "yellow",
          }),
        ),
      ),
    );
  }

  retry = () => {
    return this.executeTask("retry", () => {
      this.setState({ returnToDefaultInstanceError: null });
      return this.selectInstance(
        this.deps.failure.instance.selectedOrigin,
        "Retry the mobile instance after a failed startup",
      );
    });
  };

  returnToDefaultInstance = () => {
    return this.executeTask("returnToDefaultInstance", () => {
      this.setState({ retryError: null });
      return this.selectInstance(
        null,
        "Return to the default deployment after a failed startup",
      );
    });
  };

  private selectInstance(
    origin: string | null,
    context: string,
  ): Effect.Effect<void, unknown> {
    const { mobileInstance, services } = this.deps.failure;
    return Effect.tryPromise({
      try: () => mobileInstance.selectInstance(origin),
      catch: (error) => error,
    }).pipe(
      Effect.tapError(
        reportRecoveryFailure(services.errorHandling, {
          context,
          errorClass: "red",
        }),
      ),
      Effect.uninterruptible,
    );
  }
}
