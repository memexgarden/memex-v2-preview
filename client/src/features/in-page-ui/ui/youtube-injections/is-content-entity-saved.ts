import type { ExtGlobalUIState } from "@/features/global-ui-state/types";
import { resolveCurrentContentEntity } from "@/features/core/utils/content-entity-cache";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";

export const isContentEntitySaved = (globalState: ExtGlobalUIState) => {
  const entity = resolveCurrentContentEntity(globalState);
  if (entity == null) {
    return false;
  }
  return (
    globalState.optimisticSavedContentEntityIds.has(entity.id) ||
    entity.unsaved !== true ||
    (entity.tag_ids != null && entity.tag_ids.length > 0) ||
    getContentEntityReferenceIds(
      globalState.referencesByContentEntityId[entity.id]?.contentEntityIds,
    ).some((id) => globalState.contentEntities[id]?.type === "annotation")
  );
};
