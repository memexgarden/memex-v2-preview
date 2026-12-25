import type { JSONContent } from "@tiptap/core";
import { extractReferencesFromTiptapJSON as extractReferencesAndTagsFromTiptapJSON } from "@app/common/features/core/utils/content/extract-references-from-tiptap";
import type {
  AnnotationEntity,
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import { getCachedReferencesForEntity } from "../utils/content-reference-cache";
import type {
  OptimisticAnnotationEntity,
  ReferencedAnnotationSelector,
  SaveNoteToPageRequest,
  UnsavedAnnotationSaveEntry,
} from "./annotation-save-types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type NoteDraftDeps = Pick<
  GlobalUIPartDeps,
  | "buildOptimisticNoteEntity"
  | "buildReferencedContentUnsavedReferences"
  | "buildSelectorUnsavedReferences"
  | "collectReferencedSelectorsFromReferenceIds"
  | "getState"
>;

/** The note of a save request, with its tags and references from the cache. */
export function describeNote(
  deps: NoteDraftDeps,
  request: SaveNoteToPageRequest,
  noteId: AnnotationEntity["id"],
): {
  noteEntity: OptimisticAnnotationEntity;
  referenceIds: ContentEntity["id"][];
  referencedSelectors: ReferencedAnnotationSelector[];
  tagIds: TagEntity["id"][];
} {
  const { note, targetContentId, isUpdate, options } = request;
  const state = deps.getState();
  const cachedNote = state.contentEntities[noteId];
  const existingAnnotation =
    cachedNote?.type === "annotation"
      ? (cachedNote as AnnotationEntity)
      : undefined;
  const { referenceContentIds = [], tag_ids = [] } =
    extractReferencesAndTagsFromTiptapJSON({ content: note });
  const excludedReferenceIds = new Set(options?.excludedReferenceIds ?? []);
  const existingReferenceIds =
    existingAnnotation && isUpdate
      ? [
          ...getContentEntityReferenceIds(
            getCachedReferencesForEntity(state, noteId)?.contentEntityIds,
          ),
          ...(Array.isArray(existingAnnotation.reference_content_ids)
            ? existingAnnotation.reference_content_ids
            : []),
          ...(extractReferencesAndTagsFromTiptapJSON({
            content: existingAnnotation.content as JSONContent,
          }).referenceContentIds ?? []),
        ]
      : [];
  const referenceIds = [
    ...new Set([...referenceContentIds, ...existingReferenceIds]),
  ].filter((referenceId) => !excludedReferenceIds.has(referenceId));
  const tagIds = [
    ...new Set([
      ...tag_ids,
      ...((isUpdate && existingAnnotation?.tag_ids) || []),
    ]),
  ];
  return {
    noteEntity: deps.buildOptimisticNoteEntity({
      noteId,
      note,
      tagIds,
      referenceIds,
      existingAnnotation,
      isPrivate: options?.private,
    }),
    referenceIds,
    referencedSelectors: deps.collectReferencedSelectorsFromReferenceIds({
      referenceIds,
      targetContentId,
    }),
    tagIds,
  };
}

/**
 * The local copy of a note, from the data of the account that writes it. An
 * account change clears that data, so a save takes the copy before it waits.
 */
export function captureNoteDraft(
  deps: NoteDraftDeps,
  request: SaveNoteToPageRequest,
  noteId: AnnotationEntity["id"],
): UnsavedAnnotationSaveEntry {
  const { targetContentId, options } = request;
  const { noteEntity, referenceIds, referencedSelectors, tagIds } =
    describeNote(deps, request, noteId);
  return {
    annotationId: noteId,
    targetContentId,
    referenceCacheKey: options?.referenceCacheKey ?? targetContentId,
    noteEntity: { ...noteEntity, user_id: request.ownerId },
    unsavedReferences: [
      ...deps.buildReferencedContentUnsavedReferences({
        referenceIds: [targetContentId, ...referenceIds],
        existingReferences: [],
      }),
      ...deps.buildSelectorUnsavedReferences(referencedSelectors),
    ],
    publicToken:
      options?.sharedResourceId != null
        ? undefined
        : deps.getState().publicTokenByContentEntityId[targetContentId],
    sharedResourceId: options?.sharedResourceId,
    relatedContentIds: referenceIds,
    tag_ids: tagIds,
    isUpdate: request.isUpdate ?? false,
    savedAt: request.submittedAt,
  };
}

/**
 * The cached page of a draft can lack data that a retry needs, for example the
 * uploaded file of a PDF. Only the reference that the save built has it.
 */
export function withFullReferences(
  draft: UnsavedAnnotationSaveEntry,
  references: UnsavedAnnotationSaveEntry["unsavedReferences"],
): UnsavedAnnotationSaveEntry {
  const fullIds = new Set(references.map((item) => item.clientReferenceId));
  return {
    ...draft,
    unsavedReferences: [
      ...references,
      ...draft.unsavedReferences.filter(
        (item) => !fullIds.has(item.clientReferenceId),
      ),
    ],
  };
}
