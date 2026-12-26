import { useSyncExternalStore } from "react";
import type { AppLifecycleServiceInterface } from "~/features/mobile-app-update/services/types";

/** The theme of the phone, also after the person changes it. */
export function useSystemColorScheme(
  appLifecycle: AppLifecycleServiceInterface,
) {
  return useSyncExternalStore(
    (listener) => appLifecycle.subscribeToSystemColorScheme(listener),
    () => appLifecycle.getSystemColorScheme(),
  );
}
