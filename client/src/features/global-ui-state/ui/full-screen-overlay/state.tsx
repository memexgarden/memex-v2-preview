import { useSyncExternalStore } from "react";
import type {
  FullScreenOverlayState,
  FullScreenOverlayStoreContract,
} from "../../types";

export function useFullScreenOverlayState(
  store: FullScreenOverlayStoreContract,
): FullScreenOverlayState {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
