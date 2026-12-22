import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import type { ExtGlobalUIState } from "@/features/global-ui-state/types";

/** The selector of the clicked highlight, or null when it is not a selector. */
export function getClickedSelector(params: {
  clickedSelectorId: string | null;
  contentEntities: ExtGlobalUIState["contentEntities"];
}): SelectorEntity | null {
  const selectorId = params.clickedSelectorId;
  if (!selectorId) {
    return null;
  }
  const entity = params.contentEntities[selectorId];

  return entity?.type === "selector" ? (entity as SelectorEntity) : null;
}
