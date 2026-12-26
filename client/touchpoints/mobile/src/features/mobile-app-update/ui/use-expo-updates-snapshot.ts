import { useSyncExternalStore } from "react";
import type {
  ExpoUpdatesServiceInterface,
  ExpoUpdatesSnapshot,
} from "../services/types";

/** The state of an update of the app, also after it changes. */
export function useExpoUpdatesSnapshot(
  expoUpdates: ExpoUpdatesServiceInterface,
): ExpoUpdatesSnapshot {
  return useSyncExternalStore(
    (listener) => expoUpdates.subscribeToSnapshot(listener),
    () => expoUpdates.getSnapshot(),
  );
}
