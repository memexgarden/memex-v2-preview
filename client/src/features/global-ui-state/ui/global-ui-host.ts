import type { ExtUIEvent } from "@/ui-scripts/types";
import type { ExtGlobalUIState } from "../types";
import type {
  BaseGlobalUILogic,
  ExtUIDependencies,
  ExtUIPlugins,
} from "./base-logic";
import type { FullScreenOverlayStore } from "./full-screen-overlay/full-screen-overlay-store";

/** Gives the parts the exact signature of each Logic method they call. */
type HostLogic = BaseGlobalUILogic<ExtUIDependencies, ExtGlobalUIState>;

/**
 * What BaseGlobalUILogic gives to the parts that it delegates to. The Logic
 * keeps the one state: a part reads it through the Logic and changes it with
 * `setSharedState`. Each part names the fields that it uses in its own deps
 * type.
 */
export type GlobalUIHost = {
  services: ExtUIDependencies["services"];
  events: {
    emitDetached(event: ExtUIEvent): void;
    listen(listener: (event: ExtUIEvent) => void): () => void;
  };
  fullScreenOverlayStore: FullScreenOverlayStore;
  setSharedState(updates: Partial<ExtGlobalUIState>): void;
  emitSharedEvent(event: ExtUIEvent): void;
  getActiveEditor: HostLogic["getActiveEditor"];
  addContentEntitiesToCache: HostLogic["addContentEntitiesToCache"];
  bgModules: ExtUIDependencies["bgModules"];
  getSignal: () => AbortSignal;
  getState: () => ExtGlobalUIState;
  plugins: ExtUIPlugins;
  reportContentProcessingError: HostLogic["reportContentProcessingError"];
  requestUpgradeFlow: HostLogic["requestUpgradeFlow"];
  trackContentProcessing: HostLogic["trackContentProcessing"];
};
