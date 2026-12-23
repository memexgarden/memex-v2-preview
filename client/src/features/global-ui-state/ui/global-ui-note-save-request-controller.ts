import type {
  SaveNoteToPageRequest,
  SaveNoteToPageResult,
  UnsavedAnnotationSaveEntry,
} from "./annotation-save-types";
import { isReadOnlyDemoAccountError } from "@app/common/features/core/errors/read-only-demo-error";
import type { ExtGlobalUIState } from "../types";
import type {
  AnnotationEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import {
  getContentEntityReferenceIds,
  mergeContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { extractReferencesFromTiptapJSON as extractReferencesAndTagsFromTiptapJSON } from "@app/common/features/core/utils/content/extract-references-from-tiptap";
import type { JSONContent } from "@tiptap/core";
import { getCachedReferencesForEntity } from "../utils/content-reference-cache";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUINoteSaveRequestControllerDeps = Pick<
  GlobalUIPartDeps,
  | "applyOptimisticNoteToCache"
  | "applySavedUnsavedReferenceEntities"
  | "bgModules"
  | "buildOptimisticNoteEntity"
  | "buildReferencedContentUnsavedReferences"
  | "buildSelectorUnsavedReferences"
  | "buildSourceContentUnsavedReferenceForNoteSave"
  | "clearSourceContentUnsavedReferenceForNoteSave"
  | "collectReferencedSelectorsFromReferenceIds"
  | "decrementInFlightSourceContentSave"
  | "emitSharedEvent"
  | "events"
  | "generateContentId"
  | "getSavedEntityForUnsavedReference"
  | "getSignal"
  | "getState"
  | "hasInFlightSourceContentSave"
  | "incrementInFlightSourceContentSave"
  | "markOptimisticNotePersisted"
  | "removeUnsavedAnnotationSaveEntries"
  | "resolveOnboardingSubstepIdsForNoteSave"
  | "rollbackOptimisticNoteCache"
  | "services"
  | "setSharedState"
  | "showReadOnlyDemoAccountOverlay"
  | "trackContentProcessing"
  | "upsertUnsavedAnnotationSaveEntry"
  | "withTabBlocking"
>;

/**
 * Runs one note save request: it shows the note in the cache, saves the
 * source content when it is not saved yet, sends the save and applies or
 * rolls back the result.
 */
export class GlobalUINoteSaveRequestController {
  constructor(private readonly deps: GlobalUINoteSaveRequestControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  executeSaveNoteToPageRequest = async (
    request: SaveNoteToPageRequest,
  ): Promise<SaveNoteToPageResult> => {
    const { note, targetContentId, pregeneratedId, isUpdate, options } =
      request;

    return this.deps.withTabBlocking(async () => {
      let noteId: AnnotationEntity["id"] | undefined;
      let optimisticCacheSnapshot:
        ReturnType<typeof this.deps.applyOptimisticNoteToCache> | undefined;
      let didApplyOptimisticNote = false;
      let optimisticReferenceTargetId = targetContentId;
      let unsavedAnnotationSaveEntry: UnsavedAnnotationSaveEntry | undefined;
      let trackedSourceContentSave = false;
      let sourceSaveTrackingHandedOff = false;
      try {
        let existingAnnotationCandidate = pregeneratedId
          ? this.state.contentEntities[pregeneratedId]
          : undefined;
        let existingAnnotation: AnnotationEntity | undefined =
          existingAnnotationCandidate?.type === "annotation"
            ? (existingAnnotationCandidate as AnnotationEntity)
            : undefined;
        let existingTagsForNote: TagEntity["id"][] = [];
        if (existingAnnotation && isUpdate) {
          existingTagsForNote = existingAnnotation.tag_ids ?? [];
        } else if (!targetContentId) {
          throw new Error("No target content ID found");
        }

        if (!note || note.content === undefined) {
          throw new Error("No note provided");
        }

        noteId = pregeneratedId;
        if (!noteId) {
          noteId = await this.deps.generateContentId("annotation");
        }

        const { referenceContentIds = [], tag_ids = [] } =
          extractReferencesAndTagsFromTiptapJSON({
            content: note,
          });
        const excludedReferenceIds = new Set(
          options?.excludedReferenceIds ?? [],
        );
        const existingContentReferenceIds =
          existingAnnotation && isUpdate
            ? extractReferencesAndTagsFromTiptapJSON({
                content: existingAnnotation.content as JSONContent,
              }).referenceContentIds
            : [];
        const existingReferenceIds =
          existingAnnotation && isUpdate
            ? Array.from(
                new Set([
                  ...getContentEntityReferenceIds(
                    getCachedReferencesForEntity(this.state, noteId)
                      ?.contentEntityIds,
                  ),
                  ...(Array.isArray(existingAnnotation.reference_content_ids)
                    ? existingAnnotation.reference_content_ids
                    : []),
                  ...(existingContentReferenceIds ?? []),
                ]),
              ).filter((referenceId) => !excludedReferenceIds.has(referenceId))
            : [];

        const alltag_ids = [...new Set([...tag_ids, ...existingTagsForNote])];

        const allReferenceIds = Array.from(
          new Set([...referenceContentIds, ...existingReferenceIds]),
        ).filter((referenceId) => !excludedReferenceIds.has(referenceId));
        const newReferenceContentIds = allReferenceIds;
        const referencedSelectors =
          this.deps.collectReferencedSelectorsFromReferenceIds({
            referenceIds: newReferenceContentIds,
            targetContentId,
          });
        const newSelectors = referencedSelectors.filter(
          (selector) => selector.unsaved,
        );
        const onboardingSubstepIds =
          await this.deps.resolveOnboardingSubstepIdsForNoteSave({
            newSelectors,
            newReferenceContentIds,
            targetContentId,
          });

        const noteEntity = this.deps.buildOptimisticNoteEntity({
          noteId,
          note,
          tagIds: alltag_ids,
          referenceIds: allReferenceIds,
          existingAnnotation,
          isPrivate: options?.private,
        });
        optimisticReferenceTargetId =
          options?.referenceCacheKey ?? targetContentId;
        optimisticCacheSnapshot = this.deps.applyOptimisticNoteToCache({
          noteEntity,
          targetContentId: optimisticReferenceTargetId,
          sourceContentId: targetContentId,
          referenceIds: allReferenceIds,
          tagIds: alltag_ids,
        });
        didApplyOptimisticNote = true;

        const sourceContentUnsavedReference =
          await this.deps.buildSourceContentUnsavedReferenceForNoteSave(
            targetContentId,
          );
        const sourceContentUnsavedReferences = sourceContentUnsavedReference
          ? [sourceContentUnsavedReference]
          : [];
        const referencedContentUnsavedReferences =
          this.deps.buildReferencedContentUnsavedReferences({
            referenceIds: allReferenceIds,
            existingReferences: sourceContentUnsavedReferences,
          });
        const selectorUnsavedReferences =
          this.deps.buildSelectorUnsavedReferences(referencedSelectors);
        const unsavedReferences = [
          ...sourceContentUnsavedReferences,
          ...referencedContentUnsavedReferences,
          ...selectorUnsavedReferences,
        ];

        if (onboardingSubstepIds.length > 0) {
          this.deps.emitSharedEvent({
            type: "onboarding_completeSubsteps",
            substepIds: onboardingSubstepIds,
          });
        }

        unsavedAnnotationSaveEntry = {
          annotationId: noteId,
          targetContentId,
          referenceCacheKey: optimisticReferenceTargetId,
          noteEntity,
          unsavedReferences,
          publicToken:
            options?.sharedResourceId != null
              ? undefined
              : this.state.publicTokenByContentEntityId[targetContentId],
          sharedResourceId: options?.sharedResourceId,
          relatedContentIds: allReferenceIds,
          tag_ids: alltag_ids,
          isUpdate: isUpdate ?? false,
          savedAt: Date.now(),
        };

        if (sourceContentUnsavedReference) {
          this.deps.incrementInFlightSourceContentSave(targetContentId);
          trackedSourceContentSave = true;
        }

        const saveResult =
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user saves this note, so the save must finish after cleanup.
          await this.deps.bgModules.pageInteractions.saveAnnotationWithRelationships(
            {
              annotationId: noteId,
              annotationMetadata: {
                content: noteEntity.content,
                ...(noteEntity.private === true ? { private: true } : {}),
              },
              unsavedReferences,
              relatedContentIds: allReferenceIds,
              publicToken:
                options?.sharedResourceId != null
                  ? undefined
                  : this.state.publicTokenByContentEntityId[targetContentId],
              sharedResourceId: options?.sharedResourceId,
              tag_ids: alltag_ids,
              isUpdate: isUpdate ?? false,
            },
          );
        const saveContentResult =
          saveResult && !("processingRequestId" in saveResult)
            ? saveResult
            : undefined;
        const saveReceiptResult =
          saveResult && "processingRequestId" in saveResult
            ? saveResult
            : undefined;

        this.deps.applySavedUnsavedReferenceEntities({
          saveResult: saveContentResult,
          unsavedReferences,
        });

        if (sourceContentUnsavedReference) {
          const savedSourceEntity = this.deps.getSavedEntityForUnsavedReference(
            {
              reference: sourceContentUnsavedReference,
              savedEntities: saveContentResult?.entities ?? [],
            },
          );
          const savedTargetContentId = savedSourceEntity?.id;
          if (
            savedTargetContentId != null &&
            savedTargetContentId !== targetContentId
          ) {
            const stateAfterReferenceSave = this.state;
            const oldTargetReferences =
              stateAfterReferenceSave.referencesByContentEntityId[
                targetContentId
              ];
            const savedTargetReferences =
              stateAfterReferenceSave.referencesByContentEntityId[
                savedTargetContentId
              ];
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

            this.deps.setSharedState({
              referencesByContentEntityId: nextReferencesByContentEntityId,
            });
          }
        }

        if (
          sourceContentUnsavedReference &&
          this.state.currentContentEntity === targetContentId
        ) {
          const currentContentEntity =
            this.state.contentEntities[targetContentId];
          if (currentContentEntity?.unsaved === true) {
            const updatedContentEntities: ExtGlobalUIState["contentEntities"] =
              {
                ...this.state.contentEntities,
                [targetContentId]: {
                  ...currentContentEntity,
                  unsaved: false,
                } as CachedContentEntity,
              };
            this.deps.setSharedState({
              contentEntities: updatedContentEntities,
            });
          }
        }

        if (sourceContentUnsavedReference) {
          if (saveReceiptResult) {
            sourceSaveTrackingHandedOff = true;
            const finishPendingSourceSave = (succeeded: boolean) => {
              this.deps.decrementInFlightSourceContentSave(targetContentId);
              if (
                succeeded &&
                !this.deps.hasInFlightSourceContentSave(targetContentId)
              ) {
                this.deps.clearSourceContentUnsavedReferenceForNoteSave(
                  targetContentId,
                );
              }
            };
            this.deps.trackContentProcessing(
              {
                jobId: saveReceiptResult.processingRequestId,
                entityId: noteId,
                contentEntityId: noteId,
              },
              {
                onSaved: async (entity) => {
                  finishPendingSourceSave(true);
                  return entity;
                },
                onFailed: async (error) => {
                  finishPendingSourceSave(false);
                  this.deps.bgModules.errorHandling.events.emitDetached({
                    type: "captureError",
                    error,
                    options: {
                      context: "global-ui-state:note-receipt-save-failed",
                      errorClass: "red",
                    },
                  });
                  this.deps.emitSharedEvent({
                    type: "showError",
                    errorCategory: "red",
                    message:
                      "Error saving highlight: " +
                      (error instanceof Error ? error.message : String(error)),
                  });
                },
                settled: false,
              },
            );
          } else {
            this.deps.decrementInFlightSourceContentSave(targetContentId);
            sourceSaveTrackingHandedOff = true;
            if (!this.deps.hasInFlightSourceContentSave(targetContentId)) {
              this.deps.clearSourceContentUnsavedReferenceForNoteSave(
                targetContentId,
              );
            }
          }
        }

        if (newSelectors.length > 0) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: this records the onboarding step of the saved note, so it must finish after cleanup.
          await this.deps.bgModules.onboarding
            .trackAnnotationSave({
              newSelectors,
            })
            .catch((error) => {
              // oxlint-disable-next-line architecture/logic-signal -- Rule W: the onboarding write runs to the end after cleanup, so its failure is still logged.
              this.deps.services.logger.error(
                "Failed to track onboarding annotation save",
                { error },
              );
            });
        }
        await this.deps
          .removeUnsavedAnnotationSaveEntries([noteId])
          .catch((error) => {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the local backup is cleared after cleanup too, so its failure is still logged.
            this.deps.services.logger.error(
              "Failed to clear persisted unsaved annotation save",
              { error },
            );
          });
        this.deps.markOptimisticNotePersisted(noteId);
      } catch (error) {
        if (trackedSourceContentSave && !sourceSaveTrackingHandedOff) {
          this.deps.decrementInFlightSourceContentSave(targetContentId);
        }
        // A read-only denial cannot be retried as an offline draft.
        const readOnly = isReadOnlyDemoAccountError(error);
        if (
          didApplyOptimisticNote &&
          noteId != null &&
          optimisticCacheSnapshot != null &&
          (readOnly || unsavedAnnotationSaveEntry == null)
        ) {
          this.deps.rollbackOptimisticNoteCache({
            noteId,
            targetContentId: optimisticReferenceTargetId,
            ...optimisticCacheSnapshot,
          });
        }
        if (readOnly) {
          this.deps.showReadOnlyDemoAccountOverlay();
          return;
        }
        if (unsavedAnnotationSaveEntry != null) {
          const failedNoteEntity = {
            ...unsavedAnnotationSaveEntry.noteEntity,
            localSaveFailed: true,
          } as UnsavedAnnotationSaveEntry["noteEntity"];
          const failedEntry = {
            ...unsavedAnnotationSaveEntry,
            noteEntity: failedNoteEntity,
          };
          const failedNoteId = failedEntry.annotationId;
          this.deps.setSharedState({
            contentEntities: {
              ...this.state.contentEntities,
              [failedNoteId]: failedNoteEntity,
            },
          });
          await this.deps.upsertUnsavedAnnotationSaveEntry(failedEntry);
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the note save runs to the end after cleanup, so its failure is still reported.
          this.deps.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message:
              "There was an issue saving your note. We saved it to local storage so you can retry",
          } as ExtUIEvent);
          return noteId;
        }

        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the note save runs to the end after cleanup, so its failure is still reported.
        this.deps.events.emitDetached({
          type: "showError",
          errorCategory: "red",
          message: "Error saving note to page: " + (error as Error).message,
        } as ExtUIEvent);
        throw error;
      }
    });
  };
}
