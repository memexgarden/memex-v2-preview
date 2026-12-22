import type {
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { hasPdfGeometrySelector } from "@/utils/pdf-geometry-selectors";
import { isSelectorOnCurrentPage } from "../global-logic-plugin/selector-context";

/** The selectors that the open viewer document can show, exact PDF regions first. */
export function getSelectorsForViewerDocument({
  contentEntities,
  currentContentEntityId,
  selectors,
}: {
  contentEntities: Record<string, ContentEntity>;
  currentContentEntityId: string | undefined;
  selectors: SelectorEntity[];
}): SelectorEntity[] {
  const currentPageSelectors = currentContentEntityId
    ? selectors.filter((selector) =>
        isSelectorOnCurrentPage({
          cache: contentEntities,
          currentContentEntityId,
          selector,
        }),
      )
    : selectors;
  return [...currentPageSelectors].sort(
    (a, b) =>
      Number(hasPdfGeometrySelector(b)) - Number(hasPdfGeometrySelector(a)),
  );
}

export function getAutoRenderableSelectors(
  selectors: SelectorEntity[],
): SelectorEntity[] {
  return selectors.filter(
    (selector) => selector.selector_type !== "text_chunk",
  );
}
