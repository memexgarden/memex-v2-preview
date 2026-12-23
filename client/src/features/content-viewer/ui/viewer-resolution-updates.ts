import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { shouldApplyViewerContentEntityUpdate } from "./page-document-helpers";
import type { ViewerResolution } from "./page-model";

function withEntity(
  resolution: ViewerResolution,
  entity: ContentEntity,
): ViewerResolution {
  return {
    ...resolution,
    resolvedDocument: { ...resolution.resolvedDocument, entity },
  };
}

/** Shows the saved entity, unless another document replaced the unsaved one. */
export function replaceSavedViewerEntity({
  resolution,
  savedEntity,
  sourceUrl,
  unsavedEntityId,
}: {
  resolution: ViewerResolution | null;
  savedEntity: ContentEntity;
  sourceUrl: string;
  unsavedEntityId: string;
}): ViewerResolution | null {
  if (
    !resolution ||
    resolution.resolvedDocument.sourceUrl !== sourceUrl ||
    resolution.resolvedDocument.entity.id !== unsavedEntityId
  ) {
    return resolution;
  }
  return withEntity(resolution, savedEntity);
}

/** Shows an updated entity when it belongs to the shown document. */
export function applyViewerEntityUpdate(
  resolution: ViewerResolution | null,
  entity: ContentEntity,
): ViewerResolution | null {
  if (
    !resolution ||
    !shouldApplyViewerContentEntityUpdate({
      currentEntity: resolution.resolvedDocument.entity,
      currentSourceUrl: resolution.resolvedDocument.sourceUrl.trim(),
      updatedEntity: entity,
    })
  ) {
    return resolution;
  }
  return withEntity(resolution, entity);
}
