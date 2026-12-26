import type { HighlightingTooltipCore } from "./tooltip-core";
import { isTooltipBlockedForCurrentPage } from "./tooltip-settings-actions";
import { getLiveTextSelectionRange } from "./tooltip-visibility";

/** Where a selection starts and ends, to tell a new one from an older one. */
type SelectionPlace = Pick<
  Range,
  "startContainer" | "startOffset" | "endContainer" | "endOffset"
>;

const isSamePlace = (a: SelectionPlace, b: SelectionPlace | null) =>
  a.startContainer === b?.startContainer &&
  a.startOffset === b.startOffset &&
  a.endContainer === b.endContainer &&
  a.endOffset === b.endOffset;

/**
 * A reader can select text before the tooltip starts, or before the page and
 * its settings are ready. No selection event follows then, so this reads the
 * selection when the page becomes ready. A selection from before the page was
 * blocked had its turn, so a tooltip that the reader closed stays closed.
 * Returns the function that stops it.
 */
export function watchWaitingSelection(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getState" | "getOwnerWindow">,
  openForSelection: () => void,
): () => void {
  const { globalLogic } = ctx.deps;
  let wasBlocked = true;
  let shownPlace: SelectionPlace | null = null;
  const update = () => {
    const isBlocked = isTooltipBlockedForCurrentPage(ctx);
    if (isBlocked === wasBlocked) return;
    wasBlocked = isBlocked;
    const selected = getLiveTextSelectionRange(ctx.getOwnerWindow());
    if (isBlocked) {
      shownPlace = selected?.cloneRange() ?? null;
    } else if (selected && !isSamePlace(selected, shownPlace)) {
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
