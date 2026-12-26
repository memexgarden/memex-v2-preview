import { useSyncExternalStore } from "react";
import type { AppLifecycleServiceInterface } from "~/features/mobile-app-update/services/types";

export function useSystemColorScheme(
  appLifecycle: AppLifecycleServiceInterface,
) {
  return useSyncExternalStore(
    (listener) => appLifecycle.subscribeToSystemColorScheme(listener),
    () => appLifecycle.getSystemColorScheme(),
  );
}
