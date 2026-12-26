import * as ExpoUpdates from "expo-updates";
import type { ExpoUpdatesServiceInterface, ExpoUpdatesSnapshot } from "./types";

export class ExpoUpdatesService implements ExpoUpdatesServiceInterface {
  constructor(
    private readonly deps: {
      updates: typeof ExpoUpdates;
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

  useSnapshot(): ExpoUpdatesSnapshot {
    return this.deps.updates.useUpdates();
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
