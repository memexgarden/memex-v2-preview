import type {
  DrawingSelectorEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { AnnotationHighlightingServiceInterface } from "../services/types";
import type { HighlightAnchoringGlobalLogicPluginDependencies } from "./highlight-anchoring-types";

type HighlightRenderInput = Parameters<
  AnnotationHighlightingServiceInterface["renderHighlights"]
>[0][number];
type HighlightEvent = Parameters<
  HighlightAnchoringGlobalLogicPluginDependencies["events"]["emitDetached"]
>[0];

/** Adds the color, the hover users and the event handlers to each selector. */
export function createHighlightRenderInputs({
  emitEvent,
  getHoverUsers,
  moveDrawingSelector,
  resolveColor,
  selectors,
}: {
  emitEvent: (event: HighlightEvent) => void;
  getHoverUsers: (selectorId: string) => HighlightRenderInput["hoverUsers"];
  moveDrawingSelector: (selector: DrawingSelectorEntity) => Promise<void>;
  resolveColor: (selector: SelectorEntity) => string;
  selectors: SelectorEntity[];
}): HighlightRenderInput[] {
  return selectors.map((s) => ({
    ...s,
    colorValue: resolveColor(s),
    hoverUsers: getHoverUsers(s.id),
    onPostClick: () => {
      emitEvent({ type: "highlightClicked", contentId: s.id });
    },
    onDrawingDragStart:
      s.selector_type === "drawing"
        ? () => {
            emitEvent({ type: "drawingSelectorDragStarted", contentId: s.id });
          }
        : undefined,
    onDrawingMove:
      s.selector_type === "drawing"
        ? async (updatedSelector: DrawingSelectorEntity) => {
            await moveDrawingSelector(updatedSelector);
          }
        : undefined,
  }));
}
