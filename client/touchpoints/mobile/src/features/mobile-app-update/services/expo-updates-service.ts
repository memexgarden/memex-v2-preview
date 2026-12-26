import type * as ExpoUpdates from "expo-updates";
import type { ExpoUpdatesServiceInterface, ExpoUpdatesSnapshot } from "./types";

export class ExpoUpdatesService implements ExpoUpdatesServiceInterface {
  private snapshot?: {
    context: typeof ExpoUpdates.latestContext;
    value: ExpoUpdatesSnapshot;
  };

  constructor(
    private readonly deps: {
      updates: Pick<
        typeof ExpoUpdates,
        | "isEnabled"
        | "isEmergencyLaunch"
        | "latestContext"
        | "addUpdatesStateChangeListener"
        | "checkForUpdateAsync"
        | "fetchUpdateAsync"
        | "reloadAsync"
      >;
      isDevelopment: boolean;
    },
  ) {}

  isAvailable(): boolean {
    return (
      !this.deps.isDevelopment &&
      this.deps.updates.isEnabled &&
      !this.deps.updates.isEmergencyLaunch
    );
  }

  getSnapshot(): ExpoUpdatesSnapshot {
    const context = this.deps.updates.latestContext;
    if (this.snapshot?.context !== context) {
      this.snapshot = {
        context,
        value: {
          isStartupProcedureRunning: context.isStartupProcedureRunning,
          isUpdateAvailable: context.isUpdateAvailable,
          isUpdatePending: context.isUpdatePending,
          isChecking: context.isChecking,
          isDownloading: context.isDownloading,
          availableUpdate: context.latestManifest ?? context.rollback,
          downloadedUpdate: context.downloadedManifest ?? context.rollback,
          checkError: context.checkError,
          downloadError: context.downloadError,
          lastCheckForUpdateTimeSinceRestart: context.lastCheckForUpdateTime,
        },
      };
    }
    return this.snapshot.value;
  }

  subscribeToSnapshot(listener: () => void): () => void {
    const subscription =
      this.deps.updates.addUpdatesStateChangeListener(listener);
    return () => subscription.remove();
  }

  async checkForUpdate(): Promise<{ isAvailable: boolean }> {
    const result = await this.deps.updates.checkForUpdateAsync();
    return { isAvailable: result.isAvailable };
  }

  async fetchUpdate(): Promise<{ isNew: boolean }> {
    const result = await this.deps.updates.fetchUpdateAsync();
    return { isNew: result.isNew };
  }

  async reload(params: {
    backgroundColor: string;
    spinnerColor: string;
  }): Promise<void> {
    await this.deps.updates.reloadAsync({
      reloadScreenOptions: {
        backgroundColor: params.backgroundColor,
        fade: true,
        spinner: {
          color: params.spinnerColor,
          enabled: true,
          size: "large",
        },
      },
    });
  }
}
