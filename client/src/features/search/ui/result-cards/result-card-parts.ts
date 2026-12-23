import { createResultCardActionHandlers } from "./result-card-action-handlers";
import { createResultCardClickSuppression } from "./result-card-click-suppression";
import { createResultCardClicks } from "./result-card-clicks";
import { createResultCardCopy } from "./result-card-copy";
import { createResultCardDrag } from "./result-card-drag";
import { createResultCardElements } from "./result-card-elements";
import { createResultCardExpansion } from "./result-card-expansion";
import { createResultCardLongPress } from "./result-card-long-press";
import { createResultCardOverlays } from "./result-card-overlays";
import { createResultCardPreloads } from "./result-card-preloads";
import { createResultCardShortcuts } from "./result-card-shortcuts";
import { createResultCardShrinkState } from "./result-card-shrink-state";
import { createResultCardTags } from "./result-card-tags";
import type { ResultCardCore } from "./result-card-core";

/**
 * Creates the parts of a result card and connects them. A part comes after the
 * parts that it calls.
 */
export function createResultCardParts(core: ResultCardCore) {
  const elements = createResultCardElements(core);
  const preloads = createResultCardPreloads(core);
  const suppression = createResultCardClickSuppression(core);
  const overlays = createResultCardOverlays({
    ...core,
    elements,
    preloads,
    suppression,
  });
  const tags = createResultCardTags({
    ...core,
    elements,
    overlays,
    preloads,
    suppression,
  });
  const expansion = createResultCardExpansion({ ...core, elements });
  const shrink = createResultCardShrinkState({ ...core, elements });
  const press = createResultCardLongPress({ elements, overlays, suppression });
  const drag = createResultCardDrag({
    ...core,
    elements,
    preloads,
    suppression,
  });
  const actions = createResultCardActionHandlers({ ...core, overlays });
  const copy = createResultCardCopy(core);
  const shortcuts = createResultCardShortcuts({ ...core, actions });
  const clicks = createResultCardClicks({
    ...core,
    expansion,
    overlays,
    suppression,
  });
  return {
    elements,
    preloads,
    suppression,
    overlays,
    tags,
    expansion,
    shrink,
    press,
    drag,
    actions,
    copy,
    shortcuts,
    clicks,
  };
}
