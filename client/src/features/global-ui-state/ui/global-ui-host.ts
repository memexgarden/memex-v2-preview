import type { MemexEditorRef } from "@/features/editor/ui";
import type { ExtUIEvent } from "@/ui-scripts/types";
import type { ExtGlobalUIState } from "../types";
import type { ExtUIDependencies } from "./base-logic";
import type { FullScreenOverlayStore } from "./full-screen-overlay/full-screen-overlay-store";

/**
 * What BaseGlobalUILogic gives to the parts that it delegates to. The Logic
 * keeps the one state: a part reads it through the Logic and changes it with
 * `setSharedState`. Each part names the fields that it uses in its own deps
 * type.
 */
export type GlobalUIHost = {
  services: ExtUIDependencies["services"];
  events: {
    listen(listener: (event: ExtUIEvent) => void): () => void;
  };
  fullScreenOverlayStore: FullScreenOverlayStore;
  setSharedState(updates: Partial<ExtGlobalUIState>): void;
  emitSharedEvent(event: ExtUIEvent): void;
  getActiveEditor(): MemexEditorRef | null;
};
