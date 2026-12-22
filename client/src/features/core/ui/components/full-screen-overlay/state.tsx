import { useSyncExternalStore } from "react";
import type {
  FullScreenOverlayState,
  FullScreenOverlayStoreContract,
} from "@/features/global-ui-state/types";

export function useFullScreenOverlayState(
  store: FullScreenOverlayStoreContract,
): FullScreenOverlayState {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
