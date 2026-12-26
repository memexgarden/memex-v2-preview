import type { ExtGlobalUIState } from "../types";
import type { GlobalUIPartDeps } from "./global-ui-host";
import { mergeContentEntityReferences } from "@app/common/features/page-interactions/types";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";
import type {
  SaveContentOutput,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";

type SourceDeps = Pick<
  GlobalUIPartDeps,
  "getState" | "getSavedEntityForUnsavedReference" | "setSharedState"
>;
export function applySavedNoteSource({
  deps,
  sourceContentUnsavedReference,
  saveContentResult,
  targetContentId,
  noteId,
}: {
  deps: SourceDeps;
  sourceContentUnsavedReference: SaveContentUnsavedReference;
  saveContentResult: SaveContentOutput | undefined;
  targetContentId: string;
  noteId: string;
}) {
  const savedSourceEntity = deps.getSavedEntityForUnsavedReference({
    reference: sourceContentUnsavedReference,
    savedEntities: saveContentResult?.entities ?? [],
  });
  const savedTargetContentId = savedSourceEntity?.id;
  if (
    savedTargetContentId != null &&
    savedTargetContentId !== targetContentId
  ) {
    remapNoteSource({ deps, targetContentId, savedTargetContentId, noteId });
  }

  if (deps.getState().currentContentEntity === targetContentId) {
    const currentContentEntity =
      deps.getState().contentEntities[targetContentId];
    if (currentContentEntity?.unsaved === true) {
      const updatedContentEntities: ExtGlobalUIState["contentEntities"] = {
        ...deps.getState().contentEntities,
        [targetContentId]: {
          ...currentContentEntity,
          unsaved: false,
        } as CachedContentEntity,
      };
      deps.setSharedState({
        contentEntities: updatedContentEntities,
      });
    }
  }
}
function remapNoteSource({
  deps,
  targetContentId,
  savedTargetContentId,
  noteId,
}: {
  deps: SourceDeps;
  targetContentId: string;
  savedTargetContentId: string;
  noteId: string;
}) {
  const stateAfterReferenceSave = deps.getState();
  const oldTargetReferences =
    stateAfterReferenceSave.referencesByContentEntityId[targetContentId];
  const savedTargetReferences =
    stateAfterReferenceSave.referencesByContentEntityId[savedTargetContentId];
  const noteReferences =
    stateAfterReferenceSave.referencesByContentEntityId[noteId];
  const nextReferencesByContentEntityId: ExtGlobalUIState["referencesByContentEntityId"] =
    {
      ...stateAfterReferenceSave.referencesByContentEntityId,
    };

  if (oldTargetReferences) {
    nextReferencesByContentEntityId[savedTargetContentId] = {
      contentEntityIds: mergeContentEntityReferences(
        savedTargetReferences?.contentEntityIds,
        oldTargetReferences.contentEntityIds,
      ),
      tagIds: [
        ...new Set([
          ...(savedTargetReferences?.tagIds ?? []),
          ...oldTargetReferences.tagIds,
        ]),
      ],
    };
    delete nextReferencesByContentEntityId[targetContentId];
  }

  if (noteReferences) {
    nextReferencesByContentEntityId[noteId] = {
      ...noteReferences,
      contentEntityIds: mergeContentEntityReferences(
        undefined,
        noteReferences.contentEntityIds.map((reference) => ({
          ...reference,
          id:
            reference.id === targetContentId
              ? savedTargetContentId
              : reference.id,
        })),
      ),
    };
  }

  deps.setSharedState({
    referencesByContentEntityId: nextReferencesByContentEntityId,
  });
}
