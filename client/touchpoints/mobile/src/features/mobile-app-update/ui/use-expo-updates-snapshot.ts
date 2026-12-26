import { useSyncExternalStore } from "react";
import type {
  ExpoUpdatesServiceInterface,
  ExpoUpdatesSnapshot,
} from "../services/types";

export function useExpoUpdatesSnapshot(
  expoUpdates: ExpoUpdatesServiceInterface,
): ExpoUpdatesSnapshot {
  return useSyncExternalStore(
    (listener) => expoUpdates.subscribeToSnapshot(listener),
    () => expoUpdates.getSnapshot(),
  );
}
