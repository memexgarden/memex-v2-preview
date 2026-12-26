import { Effect } from "effect";
import type { SaveContentInputInternal } from "../logic/types";
import { assertContentIdCanBeSaved } from "./assert-content-id-can-be-saved";
import { assertRelationshipSourceCanBeSaved } from "./assert-relationship-source-can-be-saved";
import { assertUnsavedReferencesCanBeSaved } from "./assert-unsaved-references-can-be-saved";
import { getAnnotationSelectorUnsavedReferences } from "./get-annotation-selector-unsaved-references";
import { getNonSelectorUnsavedReferences } from "./get-non-selector-unsaved-references";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";

/** Refuses a save that names an item of another account, before any write. */
export function assertNamedEntitiesCanBeSaved(params: {
  payload: SaveContentInputInternal;
  userId: string;
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { payload, userId, storage } = params;
    const { data, unsavedReferences = [] } = payload;
    yield* assertContentIdCanBeSaved({ data, userId, storage });
    yield* assertUnsavedReferencesCanBeSaved({
      unsavedReferences,
      userId,
      storage,
    });

    // The save of a reference with data gives the reference its final ID.
    const savedReferenceIds = new Set(
      [
        ...getNonSelectorUnsavedReferences({ unsavedReferences }),
        ...getAnnotationSelectorUnsavedReferences({ unsavedReferences }),
      ].flatMap(({ clientReferenceId, entity }) => [
        clientReferenceId,
        entity.id,
      ]),
    );
    const sourceContentIds = [
      payload.sourceContentId,
      ...unsavedReferences
        .filter((reference) => reference.relationship_type != null)
        .map((reference) => reference.clientReferenceId),
    ];
    for (const sourceContentId of new Set(sourceContentIds)) {
      if (sourceContentId && !savedReferenceIds.has(sourceContentId)) {
        yield* assertRelationshipSourceCanBeSaved({
          storage,
          userId,
          sourceContentId,
        });
      }
    }
  });
}
