import type { ErrorHandlingBackgroundRemoteInterface } from "@/features/error-handling/logic/types";

let settingsUiModulePromise: Promise<typeof import("./")> | null = null;

export function preloadSettingsUIModule(): Promise<typeof import("./")> {
  if (settingsUiModulePromise == null) {
    settingsUiModulePromise = import("./").catch((error: unknown) => {
      settingsUiModulePromise = null;
      throw error;
    });
  }
  return settingsUiModulePromise;
}

export function preloadSettingsUI(
  errorHandling?: ErrorHandlingBackgroundRemoteInterface,
): void {
  void preloadSettingsUIModule().catch((error: unknown) => {
    errorHandling?.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "Settings UI preloading",
        errorClass: "yellow",
      },
    });
  });
}
