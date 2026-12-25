import type { SaveContentItemInput } from "@app/common/features/page-interactions/handlers/types";
import { isSaveContentUrlInput } from "~/features/core/utils/is-save-content-url-input";
import type { SaveContentInputInternal } from "../logic/types";
import { extractAnnotationRelationshipIdsFromContent } from "./extract-annotation-relationship-ids-from-content";
import { getAnnotationSelectorUnsavedReferences } from "./get-annotation-selector-unsaved-references";
import { getNonSelectorUnsavedReferences } from "./get-non-selector-unsaved-references";
import { normalizeAnnotationReferenceIds } from "./normalize-annotation-reference-ids";
import type {
  AnnotationEntity,
  ContentEntity,
} from "./save-content-entity-shared";

function getHighlightTargetIds(data: Partial<ContentEntity>): string[] {
  return data.type === "selector" && typeof data.target_id === "string"
    ? [data.target_id]
    : [];
}

/**
 * The stored items that a save links a note or a highlight to. An item that
 * the same save stores is not in the list, because it gets an ID of its own.
 */
export function listSaveTargetIds(
  payload: SaveContentItemInput | SaveContentInputInternal,
): string[] {
  if (isSaveContentUrlInput(payload)) return [];
  const { data, unsavedReferences } = payload;
  const items = getNonSelectorUnsavedReferences({ unsavedReferences });
  const highlights = getAnnotationSelectorUnsavedReferences({
    unsavedReferences,
  });
  const savedHereIds = new Set([
    ...items.flatMap(({ clientReferenceId, entity }) => [
      clientReferenceId,
      entity.id,
    ]),
    // The save replaces the ID in the data of a highlight.
    ...highlights.map(({ clientReferenceId }) => clientReferenceId),
  ]);
  const targetIds = [
    ...getHighlightTargetIds(data),
    ...highlights.flatMap(({ entity }) => getHighlightTargetIds(entity)),
    ...(data.type === "annotation"
      ? normalizeAnnotationReferenceIds([
          ...extractAnnotationRelationshipIdsFromContent(
            (data as Partial<AnnotationEntity>).content,
          ),
          ...(payload.relatedContentIds ?? []),
        ])
      : []),
  ];
  return [
    ...new Set(
      targetIds
        .filter((id) => !savedHereIds.has(id))
        .map((id) => id.trim().toLowerCase()),
    ),
  ];
}
