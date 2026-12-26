import { Effect } from "effect";
import type { SaveContentInputInternal } from "../logic/types";
import { assertContentIdCanBeSaved } from "./assert-content-id-can-be-saved";
import { getAnnotationSelectorUnsavedReferences } from "./get-annotation-selector-unsaved-references";
import { getNonSelectorUnsavedReferences } from "./get-non-selector-unsaved-references";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";

/** Checks each reference that a save stores, before it stores the first one. */
export function assertUnsavedReferencesCanBeSaved(params: {
  unsavedReferences: SaveContentInputInternal["unsavedReferences"];
  userId: string;
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
}): Effect.Effect<void, unknown> {
  const { unsavedReferences, userId, storage } = params;
  const storedContent = [
    ...getNonSelectorUnsavedReferences({ unsavedReferences }).map(
      ({ entity }) => entity,
    ),
    // The save stores a highlight under the ID of its reference.
    ...getAnnotationSelectorUnsavedReferences({ unsavedReferences }).map(
      ({ clientReferenceId, entity }) => ({ ...entity, id: clientReferenceId }),
    ),
  ];
  return Effect.forEach(
    storedContent,
    (data) => assertContentIdCanBeSaved({ data, userId, storage }),
    { discard: true },
  );
}
