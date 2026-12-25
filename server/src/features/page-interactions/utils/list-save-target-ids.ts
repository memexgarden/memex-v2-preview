import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
import { isSaveContentUrlInput } from "~/features/core/utils/is-save-content-url-input";
import type { SaveContentInputInternal } from "../logic/types";
import { extractAnnotationRelationshipIdsFromContent } from "./extract-annotation-relationship-ids-from-content";
import { getAnnotationSelectorUnsavedReferences } from "./get-annotation-selector-unsaved-references";
import { getNonSelectorUnsavedReferences } from "./get-non-selector-unsaved-references";
import { normalizeAnnotationReferenceIds } from "./normalize-annotation-reference-ids";
import { remapSaveContentPayloadReferences } from "./remap-save-content-payload-references";
import type {
  AnnotationEntity,
  ContentEntity,
} from "./save-content-entity-shared";

/** Stands for the ID that the save gives to an item that it stores. */
const NEW_ID = "new";

function getHighlightTargetIds(data: Partial<ContentEntity>): string[] {
  return data.type === "selector" && typeof data.target_id === "string"
    ? [data.target_id]
    : [];
}

function getNoteReferenceIds(data: Partial<ContentEntity>): string[] {
  return data.type === "annotation"
    ? normalizeAnnotationReferenceIds(
        extractAnnotationRelationshipIdsFromContent(
          (data as Partial<AnnotationEntity>).content,
        ),
      )
    : [];
}

/**
 * The stored items that a save links a note or a highlight to. An item that
 * the same save stores is not in the list, because it gets an ID of its own.
 * The caller chooses the IDs of the references, so only the places where the
 * save puts in the new ID may leave one out.
 */
export function listSaveTargetIds(
  payload: SaveContentItemInput | SaveContentInputInternal,
): { highlightTargetIds: string[]; noteReferenceIds: string[] } {
  if (isSaveContentUrlInput(payload)) {
    return { highlightTargetIds: [], noteReferenceIds: [] };
  }
  const { unsavedReferences } = payload;
  const highlights = getAnnotationSelectorUnsavedReferences({
    unsavedReferences,
  });
  // The save stores these first, so a highlight can point to one of them. It
  // cannot point to another highlight of the save.
  const otherItems = getNonSelectorUnsavedReferences({ unsavedReferences });
  const newItemIds = new Map(
    otherItems.flatMap(({ clientReferenceId, entity }) =>
      [clientReferenceId, entity.id]
        .filter((id) => id != null)
        .map((id) => [id, NEW_ID] as const),
    ),
  );
  const { data, relatedContentIds } = remapSaveContentPayloadReferences({
    payload,
    savedReferenceIdsByClientId: new Map([
      ...newItemIds,
      ...highlights.map(
        ({ clientReferenceId }) => [clientReferenceId, NEW_ID] as const,
      ),
    ]),
  });
  return {
    highlightTargetIds: normalizeIds([
      ...getHighlightTargetIds(data),
      ...highlights.flatMap(({ entity }) =>
        getHighlightTargetIds(entity).map((id) => newItemIds.get(id) ?? id),
      ),
    ]),
    noteReferenceIds: normalizeIds([
      // The save stores a contained note as it is, without new IDs in its text.
      ...otherItems.flatMap(({ entity }) => getNoteReferenceIds(entity)),
      ...getNoteReferenceIds(data),
      ...(data.type === "annotation"
        ? normalizeAnnotationReferenceIds(relatedContentIds)
        : []),
    ]),
  };
}

const normalizeIds = (ids: string[]) => [
  ...new Set(
    ids.filter((id) => id !== NEW_ID).map((id) => id.trim().toLowerCase()),
  ),
];
