import { areNormalizedContentReferencesEqual } from "./reference-equality";
import type {
  OptimisticAnnotationEntity,
  SaveNoteToPageRequest,
} from "./annotation-save-types";
import type { ExtGlobalUIState } from "../types";
import type {
  AnnotationEntity,
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import {
  getContentEntityReferenceIds,
  toContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import { extractReferencesFromTiptapJSON as extractReferencesAndTagsFromTiptapJSON } from "@app/common/features/annotations/util/construct-annotation-storage-object";
import type { JSONContent } from "@tiptap/core";
import {
  resolveCachedContentEntityByAnyId,
  getPublicNoteReferenceCacheKeys,
} from "../utils/content-reference-cache";
import type { NormalizedContentReferences } from "../types";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIOptimisticNotesControllerDeps = Pick<
  GlobalUIPartDeps,
  "getState" | "setSharedState"
>;

/**
 * Shows a note in the cache before its save completes, marks it as saved
 * when the save completes, and rolls the cache back when the save fails.
 */
export class GlobalUIOptimisticNotesController {
  constructor(private readonly deps: GlobalUIOptimisticNotesControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  /** The notes whose read the parts wait to confirm. */
  private readonly annotationIdsAwaitingReadConfirmation = new Set<
    AnnotationEntity["id"]
  >();

  addAnnotationAwaitingReadConfirmation(id: AnnotationEntity["id"]): void {
    this.annotationIdsAwaitingReadConfirmation.add(id);
  }

  /** A read returned the note, so the parts stop waiting for it. */
  confirmAnnotationRead(id: AnnotationEntity["id"]): void {
    this.annotationIdsAwaitingReadConfirmation.delete(id);
  }

  /** Stops waiting for a note; true when the parts waited for it. */
  forgetAnnotationAwaitingReadConfirmation(
    id: AnnotationEntity["id"],
  ): boolean {
    return this.annotationIdsAwaitingReadConfirmation.delete(id);
  }

  getAnnotationIdsAwaitingReadConfirmation(): AnnotationEntity["id"][] {
    return [...this.annotationIdsAwaitingReadConfirmation];
  }

  buildOptimisticNoteEntity(params: {
    noteId: AnnotationEntity["id"];
    note: JSONContent;
    tagIds: TagEntity["id"][];
    referenceIds: ContentEntity["id"][];
    existingAnnotation?: AnnotationEntity;
    isPrivate?: boolean;
  }): OptimisticAnnotationEntity {
    const userId = params.existingAnnotation?.user_id ?? this.state.user?.id;

    return {
      id: params.noteId,
      type: "annotation",
      ...(userId != null ? { user_id: userId } : {}),
      content: params.note,
      text: params.existingAnnotation?.text ?? "",
      ...(params.isPrivate === true ||
      params.existingAnnotation?.private === true
        ? { private: true }
        : {}),
      tag_ids: params.tagIds,
      created_at: params.existingAnnotation?.created_at ?? Date.now(),
      updated_at: Date.now(),
      unsaved: true,
    };
  }

  applyOptimisticNoteToCache(params: {
    noteEntity: OptimisticAnnotationEntity;
    targetContentId: ContentEntity["id"];
    sourceContentId?: ContentEntity["id"];
    referenceIds: ContentEntity["id"][];
    tagIds: TagEntity["id"][];
  }): {
    previousAnnotationEntity:
      ExtGlobalUIState["contentEntities"][string] | undefined;
    previousAnnotationRefs:
      ExtGlobalUIState["referencesByContentEntityId"][string] | undefined;
    previousTargetRefs:
      ExtGlobalUIState["referencesByContentEntityId"][string] | undefined;
    previousAdditionalTargetRefs: Record<
      string,
      ExtGlobalUIState["referencesByContentEntityId"][string] | undefined
    >;
    changedReferenceTargetIds: ContentEntity["id"][];
    didStartAwaitingReadConfirmation: boolean;
  } {
    const { noteEntity, targetContentId, referenceIds, tagIds } = params;
    const state = this.state;
    const referenceTargetIds =
      noteEntity.private === true
        ? [targetContentId]
        : getPublicNoteReferenceCacheKeys(this.state, {
            sourceContentId: params.sourceContentId ?? targetContentId,
            primaryReferenceCacheKey: targetContentId,
          });
    const previousAnnotationEntity = state.contentEntities[noteEntity.id];
    const didStartAwaitingReadConfirmation =
      !this.annotationIdsAwaitingReadConfirmation.has(noteEntity.id) &&
      (previousAnnotationEntity == null ||
        previousAnnotationEntity.unsaved === true);
    if (didStartAwaitingReadConfirmation) {
      this.annotationIdsAwaitingReadConfirmation.add(noteEntity.id);
    }
    const previousAnnotationRefs =
      state.referencesByContentEntityId[noteEntity.id];
    const previousTargetRefs =
      state.referencesByContentEntityId[targetContentId];
    const previousAdditionalTargetRefs: Record<
      string,
      ExtGlobalUIState["referencesByContentEntityId"][string] | undefined
    > = {};
    const changedReferenceTargetIds = new Set<ContentEntity["id"]>();
    let nextReferencesByContentEntityId:
      ExtGlobalUIState["referencesByContentEntityId"] | undefined;
    const setReferenceRow = (
      referenceTargetId: ContentEntity["id"],
      nextReferenceRow: NormalizedContentReferences,
    ) => {
      const previousReferenceRow =
        state.referencesByContentEntityId[referenceTargetId];
      if (
        areNormalizedContentReferencesEqual(
          previousReferenceRow,
          nextReferenceRow,
        )
      ) {
        return;
      }

      nextReferencesByContentEntityId ??= {
        ...state.referencesByContentEntityId,
      };
      nextReferencesByContentEntityId[referenceTargetId] = nextReferenceRow;
      changedReferenceTargetIds.add(referenceTargetId);
    };

    setReferenceRow(noteEntity.id, {
      contentEntityIds: toContentEntityReferences(referenceIds),
      tagIds,
      relationshipCounts: previousAnnotationRefs?.relationshipCounts,
    });

    for (const referenceTargetId of referenceTargetIds) {
      if (referenceTargetId !== targetContentId) {
        previousAdditionalTargetRefs[referenceTargetId] =
          state.referencesByContentEntityId[referenceTargetId];
      }

      const existingRefs =
        state.referencesByContentEntityId[referenceTargetId]
          ?.contentEntityIds ?? [];
      const existingRefIds = getContentEntityReferenceIds(existingRefs);
      const targetEntity = resolveCachedContentEntityByAnyId(
        this.state,
        referenceTargetId,
      );
      const newTargetReference =
        targetEntity?.type === "annotation"
          ? { id: noteEntity.id, type: "reply" as const }
          : { id: noteEntity.id };
      const nextRefs = existingRefIds.includes(noteEntity.id)
        ? existingRefs
        : [newTargetReference, ...existingRefs];

      setReferenceRow(referenceTargetId, {
        contentEntityIds: nextRefs,
        tagIds:
          state.referencesByContentEntityId[referenceTargetId]?.tagIds ?? [],
        relationshipCounts:
          state.referencesByContentEntityId[referenceTargetId]
            ?.relationshipCounts,
      });
    }

    this.deps.setSharedState({
      ...(nextReferencesByContentEntityId == null
        ? {}
        : {
            referencesByContentEntityId: nextReferencesByContentEntityId,
          }),
      contentEntities: {
        ...(state.contentEntities ?? {}),
        [noteEntity.id]:
          previousAnnotationEntity?.type === "annotation"
            ? {
                ...previousAnnotationEntity,
                ...noteEntity,
              }
            : noteEntity,
      },
    });

    return {
      previousAnnotationEntity,
      previousAnnotationRefs,
      previousTargetRefs,
      previousAdditionalTargetRefs,
      changedReferenceTargetIds: [...changedReferenceTargetIds],
      didStartAwaitingReadConfirmation,
    };
  }

  markOptimisticNotePersisted(noteId: AnnotationEntity["id"]): void {
    const persistedNote = this.state.contentEntities[noteId];
    if (persistedNote?.type !== "annotation") {
      return;
    }
    const {
      localSaveFailed: _localSaveFailed,
      ...noteWithoutLocalSaveFailure
    } = persistedNote as AnnotationEntity & {
      unsaved?: boolean;
      localSaveFailed?: boolean;
    };

    this.deps.setSharedState({
      contentEntities: {
        ...this.state.contentEntities,
        [noteId]: {
          ...noteWithoutLocalSaveFailure,
          unsaved: false,
        },
      },
    });
  }

  rollbackOptimisticNoteCache(params: {
    noteId: AnnotationEntity["id"];
    targetContentId: ContentEntity["id"];
    previousAnnotationEntity:
      ExtGlobalUIState["contentEntities"][string] | undefined;
    previousAnnotationRefs:
      ExtGlobalUIState["referencesByContentEntityId"][string] | undefined;
    previousTargetRefs:
      ExtGlobalUIState["referencesByContentEntityId"][string] | undefined;
    previousAdditionalTargetRefs?: Record<
      string,
      ExtGlobalUIState["referencesByContentEntityId"][string] | undefined
    >;
    changedReferenceTargetIds?: ContentEntity["id"][];
    didStartAwaitingReadConfirmation?: boolean;
  }): void {
    const {
      noteId,
      targetContentId,
      previousAnnotationEntity,
      previousAnnotationRefs,
      previousTargetRefs,
    } = params;
    const nextContentEntities: ExtGlobalUIState["contentEntities"] = {
      ...this.state.contentEntities,
    };
    let nextReferencesByContentEntityId:
      ExtGlobalUIState["referencesByContentEntityId"] | undefined;
    const changedReferenceTargetIds =
      params.changedReferenceTargetIds == null
        ? null
        : new Set(params.changedReferenceTargetIds);
    const shouldRestoreReferenceTarget = (
      referenceTargetId: ContentEntity["id"],
    ) =>
      changedReferenceTargetIds == null ||
      changedReferenceTargetIds.has(referenceTargetId);
    const restoreReferenceRow = (
      referenceTargetId: ContentEntity["id"],
      previousRefs:
        ExtGlobalUIState["referencesByContentEntityId"][string] | undefined,
    ) => {
      nextReferencesByContentEntityId ??= {
        ...this.state.referencesByContentEntityId,
      };
      if (previousRefs != null) {
        nextReferencesByContentEntityId[referenceTargetId] = previousRefs;
      } else {
        delete nextReferencesByContentEntityId[referenceTargetId];
      }
    };

    if (previousAnnotationEntity != null) {
      nextContentEntities[noteId] = previousAnnotationEntity;
    } else {
      delete nextContentEntities[noteId];
    }
    if (params.didStartAwaitingReadConfirmation === true) {
      this.annotationIdsAwaitingReadConfirmation.delete(noteId);
    }

    if (shouldRestoreReferenceTarget(noteId)) {
      restoreReferenceRow(noteId, previousAnnotationRefs);
    }

    if (shouldRestoreReferenceTarget(targetContentId)) {
      restoreReferenceRow(targetContentId, previousTargetRefs);
    }

    for (const [referenceTargetId, previousRefs] of Object.entries(
      params.previousAdditionalTargetRefs ?? {},
    )) {
      if (!shouldRestoreReferenceTarget(referenceTargetId)) {
        continue;
      }
      restoreReferenceRow(referenceTargetId, previousRefs);
    }

    this.deps.setSharedState({
      ...(nextReferencesByContentEntityId == null
        ? {}
        : {
            referencesByContentEntityId: nextReferencesByContentEntityId,
          }),
      contentEntities: nextContentEntities,
    });
  }

  private buildOptimisticNoteCacheUpdate(params: {
    request: SaveNoteToPageRequest;
    noteId: AnnotationEntity["id"];
    localSaveFailed?: true;
  }): {
    noteEntity: OptimisticAnnotationEntity & { localSaveFailed?: true };
    targetContentId: ContentEntity["id"];
    sourceContentId: ContentEntity["id"];
    referenceIds: ContentEntity["id"][];
    tagIds: TagEntity["id"][];
  } {
    const { note, targetContentId, isUpdate, options } = params.request;
    const existingAnnotationCandidate =
      this.state.contentEntities[params.noteId];
    const existingAnnotation: AnnotationEntity | undefined =
      existingAnnotationCandidate?.type === "annotation"
        ? (existingAnnotationCandidate as AnnotationEntity)
        : undefined;
    const existingTagsForNote =
      existingAnnotation && isUpdate ? (existingAnnotation.tag_ids ?? []) : [];
    const { referenceContentIds = [], tag_ids = [] } =
      extractReferencesAndTagsFromTiptapJSON({
        content: note,
      });
    const tagIds = [...new Set([...tag_ids, ...existingTagsForNote])];
    const referenceIds = Array.from(new Set(referenceContentIds));
    const optimisticReferenceTargetId =
      options?.referenceCacheKey ?? targetContentId;
    const noteEntity = {
      ...this.buildOptimisticNoteEntity({
        noteId: params.noteId,
        note,
        tagIds,
        referenceIds,
        existingAnnotation,
        isPrivate: options?.private,
      }),
      ...(params.localSaveFailed === true
        ? { localSaveFailed: true as const }
        : {}),
    };

    return {
      noteEntity,
      targetContentId: optimisticReferenceTargetId,
      sourceContentId: targetContentId,
      referenceIds,
      tagIds,
    };
  }

  applyQueuedAnnotationSaveOptimisticState(
    request: SaveNoteToPageRequest,
    noteId: AnnotationEntity["id"],
    options?: { localSaveFailed?: true },
  ): void {
    this.applyOptimisticNoteToCache(
      this.buildOptimisticNoteCacheUpdate({
        request,
        noteId,
        localSaveFailed: options?.localSaveFailed,
      }),
    );
  }
}
