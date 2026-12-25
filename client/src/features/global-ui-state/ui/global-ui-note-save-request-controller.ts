import { Effect, Result } from "effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type {
  SaveNoteToPageRequest,
  SaveNoteToPageResult,
  UnsavedAnnotationSaveEntry,
} from "./annotation-save-types";
import { isReadOnlyDemoAccountError } from "@app/common/features/core/utils/read-only-demo-error";
import { applySavedNoteSource } from "./annotation-save-source";
import { waitForStoredNote } from "@/features/core/utils/stored-note-wait";
import { hasSlowReference } from "@app/common/features/page-interactions/handlers/types";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { failOnThrow } from "../utils/fail-on-throw";
import {
  captureNoteDraft,
  describeNote,
  withFullReferences,
} from "./note-save-draft";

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
  | "getState"
  | "hasInFlightSourceContentSave"
  | "incrementInFlightSourceContentSave"
  | "keepDraftOfSlowSave"
  | "markOptimisticNotePersisted"
  | "removeUnsavedAnnotationSaveEntries"
  | "resolveOnboardingSubstepIdsForNoteSave"
  | "rollbackOptimisticNoteCache"
  | "services"
  | "setSharedState"
  | "showReadOnlyDemoAccountOverlay"
  | "trackContentProcessing"
  | "upsertUnsavedAnnotationSaveEntry"
  | "withReleasableTab"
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

  private keepDraftOfPreviousAccount(draft: UnsavedAnnotationSaveEntry) {
    return this.deps
      .upsertUnsavedAnnotationSaveEntry(draft, { keepsPageData: true })
      .pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "global-ui-state:note-draft-account-change",
                errorClass: "red",
              },
            }),
          ),
        ),
      );
  }

  executeSaveNoteToPageRequest = (
    request: SaveNoteToPageRequest,
  ): Effect.Effect<SaveNoteToPageResult, unknown> => {
    const { note, targetContentId, pregeneratedId, isUpdate, options } =
      request;

    const sameAccount = () => this.state.user?.id === request.ownerId;
    return this.deps.withReleasableTab((releaseTab) =>
      Effect.gen({ self: this }, function* () {
        const attempt = <T>(run: () => Promise<T>) =>
          Effect.tryPromise({ try: run, catch: (error) => error });
        let noteId: AnnotationEntity["id"] | undefined;
        let optimisticCacheSnapshot:
          ReturnType<typeof this.deps.applyOptimisticNoteToCache> | undefined;

        let optimisticReferenceTargetId = targetContentId;
        let unsavedAnnotationSaveEntry: UnsavedAnnotationSaveEntry | undefined;
        let draft = request.draft;
        let trackedSourceContentSave = false;
        let sourceSaveTrackingHandedOff = false;
        const outcome = yield* Effect.result(
          Effect.gen({ self: this }, function* () {
            if (!sameAccount())
              return yield* Effect.fail(new AccountChangedError());
            if (
              !targetContentId &&
              !(
                isUpdate &&
                pregeneratedId &&
                this.state.contentEntities[pregeneratedId]?.type ===
                  "annotation"
              )
            ) {
              return yield* Effect.fail(
                new Error("No target content ID found"),
              );
            }

            if (!note || note.content === undefined) {
              return yield* Effect.fail(new Error("No note provided"));
            }

            noteId = pregeneratedId;
            draft = captureNoteDraft(this.deps, request, noteId ?? "");
            if (!noteId) {
              noteId = yield* attempt(() =>
                this.deps.generateContentId("annotation"),
              );
              if (!sameAccount())
                return yield* Effect.fail(new AccountChangedError());
            }

            const {
              noteEntity,
              referenceIds: allReferenceIds,
              referencedSelectors,
              tagIds: alltag_ids,
            } = describeNote(this.deps, request, noteId);
            const newSelectors = referencedSelectors.filter(
              (selector) => selector.unsaved,
            );
            const onboardingSubstepIds = yield* attempt(() =>
              this.deps.resolveOnboardingSubstepIdsForNoteSave({
                newSelectors,
                newReferenceContentIds: allReferenceIds,
                targetContentId,
              }),
            );
            if (!sameAccount())
              return yield* Effect.fail(new AccountChangedError());

            optimisticReferenceTargetId =
              options?.referenceCacheKey ?? targetContentId;
            if (request.isCurrent())
              optimisticCacheSnapshot = this.deps.applyOptimisticNoteToCache({
                noteEntity,
                targetContentId: optimisticReferenceTargetId,
                sourceContentId: targetContentId,
                referenceIds: allReferenceIds,
                tagIds: alltag_ids,
              });

            const sourceContentUnsavedReference =
              yield* this.deps.buildSourceContentUnsavedReferenceForNoteSave(
                targetContentId,
              );
            const sourceContentUnsavedReferences = sourceContentUnsavedReference
              ? [sourceContentUnsavedReference]
              : [];
            draft = withFullReferences(draft, sourceContentUnsavedReferences);
            if (!sameAccount())
              return yield* Effect.fail(new AccountChangedError());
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

            if (request.isCurrent() && onboardingSubstepIds.length > 0) {
              this.deps.emitSharedEvent({
                type: "onboarding_completeSubsteps",
                substepIds: onboardingSubstepIds,
              });
            }

            unsavedAnnotationSaveEntry = {
              annotationId: noteId,
              targetContentId,
              referenceCacheKey: optimisticReferenceTargetId,
              noteEntity: { ...noteEntity, user_id: request.ownerId },
              unsavedReferences,
              publicToken:
                options?.sharedResourceId != null
                  ? undefined
                  : this.state.publicTokenByContentEntityId[targetContentId],
              sharedResourceId: options?.sharedResourceId,
              relatedContentIds: allReferenceIds,
              tag_ids: alltag_ids,
              isUpdate: isUpdate ?? false,
              savedAt: request.submittedAt,
            };

            if (sourceContentUnsavedReference) {
              this.deps.incrementInFlightSourceContentSave(targetContentId);
              trackedSourceContentSave = true;
            }

            const entry = unsavedAnnotationSaveEntry;
            // Without a local copy, the editor and the tab wait for the save.
            if (
              hasSlowReference(unsavedReferences) &&
              (yield* this.deps.keepDraftOfSlowSave(entry))
            ) {
              releaseTab();
              yield* request.onDraftKept(noteId);
            }
            const saveResult = yield* attempt(() =>
              // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user saves this note, so the save must finish after cleanup.
              this.deps.bgModules.pageInteractions.saveAnnotationWithRelationships(
                {
                  annotationId: entry.annotationId,
                  expectedUserId: request.ownerId,
                  draftSavedAt: entry.savedAt,
                  annotationMetadata: {
                    content: noteEntity.content,
                    ...(noteEntity.private === true ? { private: true } : {}),
                  },
                  unsavedReferences,
                  relatedContentIds: allReferenceIds,
                  publicToken: entry.publicToken,
                  sharedResourceId: options?.sharedResourceId,
                  tag_ids: alltag_ids,
                  isUpdate: isUpdate ?? false,
                },
              ),
            );
            if (saveResult && "processingRequestId" in saveResult)
              yield* waitForStoredNote(
                this.deps.bgModules.pageInteractions,
                saveResult.processingRequestId,
              );
            const cleared = yield* Effect.result(
              this.deps.removeUnsavedAnnotationSaveEntries(entry),
            );
            if (Result.isFailure(cleared))
              this.deps.services.logger.error(
                "Failed to clear persisted unsaved annotation save",
                { error: cleared.failure },
              );
            if (!request.isCurrent()) {
              if (trackedSourceContentSave)
                this.deps.decrementInFlightSourceContentSave(targetContentId);
              return;
            }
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

            if (sourceContentUnsavedReference)
              applySavedNoteSource({
                deps: this.deps,
                sourceContentUnsavedReference,
                saveContentResult,
                targetContentId,
                noteId,
              });
            if (sourceContentUnsavedReference) {
              if (saveReceiptResult) {
                sourceSaveTrackingHandedOff = true;
                const finishPendingSourceSave = (succeeded: boolean) => {
                  this.deps.decrementInFlightSourceContentSave(targetContentId);
                  if (
                    succeeded &&
                    request.isCurrent() &&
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
                      if (!request.isCurrent()) return;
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
                          (error instanceof Error
                            ? error.message
                            : String(error)),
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
              const tracked = yield* Effect.result(
                attempt(() =>
                  // oxlint-disable-next-line architecture/logic-signal -- Rule W: record the submitted note after cleanup.
                  this.deps.bgModules.onboarding.trackAnnotationSave({
                    newSelectors,
                  }),
                ),
              );
              if (Result.isFailure(tracked))
                this.deps.services.logger.error(
                  "Failed to track onboarding annotation save",
                  { error: tracked.failure },
                );
            }
            if (request.isCurrent())
              this.deps.markOptimisticNotePersisted(noteId);
          }).pipe(failOnThrow),
        );
        if (Result.isFailure(outcome)) {
          const error = outcome.failure;
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "global-ui-state:note-save",
              errorClass: "red",
            },
          });
          if (trackedSourceContentSave && !sourceSaveTrackingHandedOff) {
            this.deps.decrementInFlightSourceContentSave(targetContentId);
          }
          // A read-only denial cannot be retried as an offline draft.
          const readOnly = isReadOnlyDemoAccountError(error);
          if (
            request.isCurrent() &&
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
            if (unsavedAnnotationSaveEntry)
              yield* Effect.ignore(
                this.deps.removeUnsavedAnnotationSaveEntries(
                  unsavedAnnotationSaveEntry,
                ),
              );
            if (request.isCurrent()) this.deps.showReadOnlyDemoAccountOverlay();
            return;
          }
          if (unsavedAnnotationSaveEntry == null && !sameAccount() && draft) {
            const annotationId = noteId ?? request.pregeneratedId;
            if (annotationId) {
              yield* this.keepDraftOfPreviousAccount({
                ...draft,
                annotationId,
                noteEntity: {
                  ...draft.noteEntity,
                  id: annotationId,
                  localSaveFailed: true,
                },
              });
              return annotationId;
            }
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
            if (request.isCurrent())
              this.deps.setSharedState({
                contentEntities: {
                  ...this.state.contentEntities,
                  [failedNoteId]: failedNoteEntity,
                },
              });
            yield* this.deps.upsertUnsavedAnnotationSaveEntry(failedEntry);
            if (!sameAccount()) return noteId;
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the note save runs to the end after cleanup, so its failure is still reported.
            this.deps.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message:
                "There was an issue saving your note. We saved it to local storage so you can retry",
              staysAfterAccountChange: true,
            } as ExtUIEvent);
            return noteId;
          }

          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the note save runs to the end after cleanup, so its failure is still reported.
          if (sameAccount())
            this.deps.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Error saving note to page: " + (error as Error).message,
            } as ExtUIEvent);
          return yield* Effect.fail(error);
        }
      }),
    );
  };
}
