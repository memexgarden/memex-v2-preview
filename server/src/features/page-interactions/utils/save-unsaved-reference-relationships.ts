import { resolveRequiredReferenceIdForRelationship } from "./resolve-required-reference-id-for-relationship";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";
import type { SaveContentInputInternal } from "../logic/types";

/** Links the references that this save stored to the saved content. */
export async function saveUnsavedReferenceRelationships(params: {
  unsavedReferences: SaveContentInputInternal["unsavedReferences"];
  contentEntityId: string;
  deps: FunctionHandlerDeps;
}): Promise<void> {
  const { unsavedReferences, contentEntityId, deps } = params;
  for (const reference of unsavedReferences ?? []) {
    if (reference.relationship_type == null) {
      continue;
    }

    const sourceContentId = await resolveRequiredReferenceIdForRelationship({
      deps,
      referenceId: reference.clientReferenceId,
    });
    await deps.storage.pageInteractions.upsertContentEntityRelationship({
      sourceContentId,
      targetContentId: contentEntityId,
      relationshipType: reference.relationship_type,
    });
  }
}
