import type { HighlightingTooltipCore } from "./tooltip-core";
import { isTooltipBlockedForCurrentPage } from "./tooltip-settings-actions";
import { getLiveTextSelectionRange } from "./tooltip-visibility";

/**
 * A reader can select text before the tooltip starts, or before the page and
 * its settings are ready. No selection event follows then, so this reads the
 * selection each time the page becomes ready. Returns the function that stops it.
 */
export function watchWaitingSelection(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getState" | "getOwnerWindow">,
  openForSelection: () => void,
): () => void {
  const { globalLogic } = ctx.deps;
  let wasBlocked = true;
  const update = () => {
    const isBlocked = isTooltipBlockedForCurrentPage(ctx);
    const becameReady = wasBlocked && !isBlocked;
    wasBlocked = isBlocked;
    if (becameReady && getLiveTextSelectionRange(ctx.getOwnerWindow())) {
      openForSelection();
    }
  };
  const stopPage = globalLogic.subscribe(update);
  const stopSettings = globalLogic.plugins.settings.subscribe(update);
  update();
  return () => {
    stopPage();
    stopSettings();
  };
}
