import { Effect } from "effect";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { assertRelationshipSourceCanBeSaved } from "./assert-relationship-source-can-be-saved";
import { resolveRequiredReferenceIdForRelationship } from "./resolve-required-reference-id-for-relationship";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";
import type { SaveContentInputInternal } from "../logic/types";

/** Links the references that this save stored to the saved content. */
export function saveUnsavedReferenceRelationships(params: {
  unsavedReferences: SaveContentInputInternal["unsavedReferences"];
  contentEntityId: string;
  deps: FunctionHandlerDeps;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { unsavedReferences, contentEntityId, deps } = params;
    for (const reference of unsavedReferences ?? []) {
      if (reference.relationship_type == null) {
        continue;
      }

      const sourceContentId = yield* attempt(() =>
        resolveRequiredReferenceIdForRelationship({
          deps,
          referenceId: reference.clientReferenceId,
        }),
      );
      yield* assertRelationshipSourceCanBeSaved({
        storage: deps.storage,
        userId: deps.userId,
        sourceContentId,
      });
      yield* attemptWrite(() =>
        deps.storage.pageInteractions.upsertContentEntityRelationship({
          sourceContentId,
          targetContentId: contentEntityId,
          relationshipType: reference.relationship_type,
        }),
      );
    }
  });
}
