import type {
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { getSelectorEntitiesFromContentEntities } from "@app/common/features/core/utils/content/content-entity-utils";
import type { HighlightElement } from "../types";
import type { HighlightAnchoringGlobalLogicPluginDependencies } from "./highlight-anchoring-types";

/**
 * Focuses the highlight of one selector and removes the focus from all others.
 * Returns a range that follows the highlight, or null when it is not on the
 * page.
 */
export function selectRenderedHighlight({
  annotations,
  browser,
  contentEntities,
  hasAnnotation,
  removeHighlight,
  renderedHighlights,
  resolveSelectorColor,
  searchRoot,
  selectorId,
}: {
  annotations: Pick<
    HighlightAnchoringGlobalLogicPluginDependencies["annotations"],
    "findHighlightsByContentId" | "selectHighlight" | "setHighlightFocus"
  >;
  browser: Pick<
    HighlightAnchoringGlobalLogicPluginDependencies["browser"],
    "createLiveHighlightReferenceRange"
  >;
  contentEntities: Record<string, ContentEntity>;
  hasAnnotation: (selectorId: string) => boolean;
  removeHighlight: (selectorId: string) => void;
  renderedHighlights: ReadonlyMap<string, HighlightElement[]>;
  resolveSelectorColor: (selector: SelectorEntity) => string;
  searchRoot?: ParentNode;
  selectorId: string;
}): Range | null {
  let highlights = searchRoot
    ? annotations.findHighlightsByContentId(selectorId, searchRoot)
    : renderedHighlights.get(selectorId);

  if (!highlights || highlights.length === 0) {
    if (hasAnnotation(selectorId)) {
      highlights = annotations.findHighlightsByContentId(
        selectorId,
        searchRoot,
      );
    }
  }

  if (!highlights || highlights.length === 0) {
    return null;
  }

  const selectorEntities =
    getSelectorEntitiesFromContentEntities(contentEntities);
  const selector = selectorEntities[selectorId];

  // Remove focus from all other highlights
  for (const [otherSelectorId, otherHighlights] of renderedHighlights) {
    if (otherSelectorId !== selectorId) {
      if (
        selector?.selector_type === "text_chunk" &&
        selectorEntities[otherSelectorId]?.selector_type === "text_chunk"
      ) {
        removeHighlight(otherSelectorId);
      } else {
        annotations.setHighlightFocus(otherHighlights, false);
      }
    }
  }

  // Focus this highlight
  let colorValue: string | undefined;
  if (
    selector &&
    (selector.selector_type === "text_selector" ||
      selector.selector_type === "text_chunk")
  ) {
    colorValue = resolveSelectorColor(selector);
  }

  const selectedRect = annotations.selectHighlight(highlights, colorValue);
  if (!selectedRect) {
    return null;
  }

  return browser.createLiveHighlightReferenceRange(highlights);
}
