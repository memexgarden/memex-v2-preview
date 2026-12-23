import { Effect, Result } from "effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type {
  SaveNoteToPageRequest,
  SaveNoteToPageResult,
  UnsavedAnnotationSaveEntry,
} from "./annotation-save-types";
import { isReadOnlyDemoAccountError } from "@app/common/features/core/utils/read-only-demo-error";
import { applySavedNoteSource } from "./annotation-save-source";
import type {
  AnnotationEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { extractReferencesFromTiptapJSON as extractReferencesAndTagsFromTiptapJSON } from "@app/common/features/core/utils/content/extract-references-from-tiptap";
import type { JSONContent } from "@tiptap/core";
import { getCachedReferencesForEntity } from "../utils/content-reference-cache";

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

  executeSaveNoteToPageRequest = (
    request: SaveNoteToPageRequest,
  ): Promise<SaveNoteToPageResult> => {
    const { note, targetContentId, pregeneratedId, isUpdate, options } =
      request;

    const sameAccount = () => this.state.user?.id === request.ownerId;
    return this.deps.withTabBlocking(() =>
      Effect.runPromise(
        Effect.gen({ self: this }, function* () {
          const attempt = <T>(run: () => Promise<T>) =>
            Effect.tryPromise({ try: run, catch: (error) => error });
          let noteId: AnnotationEntity["id"] | undefined;
          let optimisticCacheSnapshot:
            ReturnType<typeof this.deps.applyOptimisticNoteToCache> | undefined;

          let optimisticReferenceTargetId = targetContentId;
          let unsavedAnnotationSaveEntry:
            UnsavedAnnotationSaveEntry | undefined;
          let trackedSourceContentSave = false;
          let sourceSaveTrackingHandedOff = false;
          const outcome = yield* Effect.result(
            Effect.gen({ self: this }, function* () {
              if (!sameAccount())
                return yield* Effect.fail(new AccountChangedError());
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
                return yield* Effect.fail(
                  new Error("No target content ID found"),
                );
              }

              if (!note || note.content === undefined) {
                return yield* Effect.fail(new Error("No note provided"));
              }

              noteId = pregeneratedId;
              if (!noteId) {
                noteId = yield* attempt(() =>
                  this.deps.generateContentId("annotation"),
                );
                if (!sameAccount())
                  return yield* Effect.fail(new AccountChangedError());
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
                        ...(Array.isArray(
                          existingAnnotation.reference_content_ids,
                        )
                          ? existingAnnotation.reference_content_ids
                          : []),
                        ...(existingContentReferenceIds ?? []),
                      ]),
                    ).filter(
                      (referenceId) => !excludedReferenceIds.has(referenceId),
                    )
                  : [];

              const alltag_ids = [
                ...new Set([...tag_ids, ...existingTagsForNote]),
              ];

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
              const onboardingSubstepIds = yield* attempt(() =>
                this.deps.resolveOnboardingSubstepIdsForNoteSave({
                  newSelectors,
                  newReferenceContentIds,
                  targetContentId,
                }),
              );
              if (!sameAccount())
                return yield* Effect.fail(new AccountChangedError());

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
              if (request.isCurrent())
                optimisticCacheSnapshot = this.deps.applyOptimisticNoteToCache({
                  noteEntity,
                  targetContentId: optimisticReferenceTargetId,
                  sourceContentId: targetContentId,
                  referenceIds: allReferenceIds,
                  tagIds: alltag_ids,
                });

              const sourceContentUnsavedReference = yield* attempt(() =>
                this.deps.buildSourceContentUnsavedReferenceForNoteSave(
                  targetContentId,
                ),
              );
              if (!sameAccount())
                return yield* Effect.fail(new AccountChangedError());
              const sourceContentUnsavedReferences =
                sourceContentUnsavedReference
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
                savedAt: Date.now(),
              };

              if (sourceContentUnsavedReference) {
                this.deps.incrementInFlightSourceContentSave(targetContentId);
                trackedSourceContentSave = true;
              }

              const entry = unsavedAnnotationSaveEntry;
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
              const cleared = yield* Effect.result(
                attempt(() =>
                  this.deps.removeUnsavedAnnotationSaveEntries(entry),
                ),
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
                    this.deps.decrementInFlightSourceContentSave(
                      targetContentId,
                    );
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
                  if (
                    !this.deps.hasInFlightSourceContentSave(targetContentId)
                  ) {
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
            }),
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
              if (request.isCurrent())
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
              if (request.isCurrent())
                this.deps.setSharedState({
                  contentEntities: {
                    ...this.state.contentEntities,
                    [failedNoteId]: failedNoteEntity,
                  },
                });
              yield* attempt(() =>
                this.deps.upsertUnsavedAnnotationSaveEntry(failedEntry),
              );
              if (!sameAccount()) return noteId;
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
            if (sameAccount())
              this.deps.events.emitDetached({
                type: "showError",
                errorCategory: "red",
                message:
                  "Error saving note to page: " + (error as Error).message,
              } as ExtUIEvent);
            return yield* Effect.fail(error);
          }
        }),
      ),
    );
  };
}
