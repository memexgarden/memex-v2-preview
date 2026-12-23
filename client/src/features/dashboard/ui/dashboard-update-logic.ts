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
  updateState: TaskState;
  updateError: string | null;
}

export class DashboardUpdateLogic extends Logic<
  DashboardUpdateLogicDependencies,
  DashboardUpdateLogicState
> {
  private isChecking = false;

  constructor(deps: DashboardUpdateLogicDependencies) {
    super({
      deps,
      initialState: {
        isUpdateAvailable: false,
        updateState: "pristine",
        updateError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    // An app resumed from the background keeps its page, so check again.
    document.addEventListener("visibilitychange", this.checkForUpdate);
    this.registerCleanup(() =>
      document.removeEventListener("visibilitychange", this.checkForUpdate),
    );
    const whenReady = this.currentInputs?.whenReady;
    if (whenReady) {
      await whenReady();
      if (this.signal.aborted) return;
    }
    void this.checkForUpdate();
  }

  private checkForUpdate = async (): Promise<void> => {
    if (
      this.isChecking ||
      this.state.isUpdateAvailable ||
      document.visibilityState !== "visible"
    ) {
      return;
    }
    this.isChecking = true;
    const signal = this.signal;
    try {
      const isUpdateAvailable =
        await this.deps.services.appUpdate.isUpdateAvailable(signal);
      if (signal.aborted) return;
      this.setState({ isUpdateAvailable });
    } catch (error) {
      if (signal.aborted) return;
      this.captureError(error, "Failed to check for a dashboard update");
    } finally {
      this.isChecking = false;
    }
  };

  update = async (): Promise<void> => {
    // oxlint-disable-next-line stack/effect-factory -- This change only passes the Service in through deps. Follow-up: memex-ey6t.
    await this.executeTask("update", async () => {
      try {
        // Fails while offline, before the running page is given up.
        await this.deps.services.appUpdate.isUpdateAvailable();
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's update loads the new build also after the button closes.
        await this.deps.services.appUpdate.reload();
      } catch (error) {
        this.captureError(error, "Failed to update the dashboard");
        throw error;
      }
    });
  };

  private captureError(error: unknown, context: string): void {
    this.deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }
}
