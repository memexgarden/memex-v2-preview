import type { DrawingSelectorEntity } from "@app/common/features/page-interactions/types";
import type { HighlightAnchoringGlobalLogicPluginDependencies } from "./highlight-anchoring-types";

/** Saves the new place of a drawing. Rejects when the save fails. */
export async function saveMovedDrawingSelector({
  deps,
  getSignal,
  updatedSelector,
}: {
  deps: Pick<
    HighlightAnchoringGlobalLogicPluginDependencies,
    "services" | "updateContentEntity"
  > & {
    events: Pick<
      HighlightAnchoringGlobalLogicPluginDependencies["events"],
      "emitDetached"
    >;
    pageInteractions: Pick<
      HighlightAnchoringGlobalLogicPluginDependencies["pageInteractions"],
      "updateSelector"
    >;
  };
  getSignal: () => AbortSignal;
  updatedSelector: DrawingSelectorEntity;
}): Promise<void> {
  try {
    await deps.pageInteractions.updateSelector({ selector: updatedSelector });
    if (getSignal().aborted) return;
    deps.updateContentEntity(updatedSelector);
  } catch (error) {
    deps.services.logger.error("Failed to persist moved drawing selector", {
      selectorId: updatedSelector.id,
      error,
    });
    deps.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "Failed to move drawing. Please try again.",
    });
    throw error;
  }
}
