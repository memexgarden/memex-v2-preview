import type { HighlightingTooltipCore } from "./tooltip-core";
import { isTooltipBlockedForCurrentPage } from "./tooltip-settings-actions";
import { getLiveTextSelectionRange } from "./tooltip-visibility";

/**
 * A reader can select text before the tooltip starts, or before the page and
 * its settings are ready. No selection event follows then, so this reads the
 * selection when the page becomes ready. A selection from before the page was
 * blocked had its turn, so a tooltip that the reader closed stays closed, until
 * the reader selects again.
 */
export function watchWaitingSelection(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getState" | "getOwnerWindow">,
  openForSelection: () => void,
) {
  const { globalLogic } = ctx.deps;
  let wasBlocked = true;
  let hadTurn = false;
  const update = () => {
    const isBlocked = isTooltipBlockedForCurrentPage(ctx);
    if (isBlocked === wasBlocked) return;
    wasBlocked = isBlocked;
    if (isBlocked) hadTurn = true;
    else if (!hadTurn && getLiveTextSelectionRange(ctx.getOwnerWindow())) {
      openForSelection();
    }
  };
  const stopPage = globalLogic.subscribe(update);
  const stopSettings = globalLogic.plugins.settings.subscribe(update);
  update();
  return {
    handleSelectionChange: () => {
      if (wasBlocked) hadTurn = false;
    },
    stop: () => {
      stopPage();
      stopSettings();
    },
  };
}
