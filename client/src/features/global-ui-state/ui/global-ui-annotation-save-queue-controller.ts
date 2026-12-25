import { Effect, Result, Semaphore } from "effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { captureNoteDraft, withFullReferences } from "./note-save-draft";
import { ensureLeadingAnnotationSourceReference } from "./annotation-source-reference";
import type {
  QueuedAnnotationSave,
  ReferencedAnnotationSelector,
  SaveNoteToPageOptions,
  SaveNoteToPageRequest,
  SaveNoteToPageResult,
  UnsavedAnnotationSaveEntry,
  UnsavedAnnotationSavesStorage,
} from "./annotation-save-types";
import type { ExtGlobalUIState } from "../types";
import type { OnboardingSubstepId } from "@app/common/features/onboarding/types";
import type {
  AnnotationEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { extractReferencesFromTiptapJSON as extractReferencesAndTagsFromTiptapJSON } from "@app/common/features/core/utils/content/extract-references-from-tiptap";
import type { JSONContent } from "@tiptap/core";
import { resolveOnboardingSubstepIdsForPendingSelectors } from "@/features/onboarding/utils/types";
import { failOnThrow } from "../utils/fail-on-throw";
import {
  resolveCachedContentEntityByAnyId,
  annotationReferencesSelectorTargetingContent,
} from "../utils/content-reference-cache";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIAnnotationSaveQueueControllerDeps = Pick<
  GlobalUIPartDeps,
  | "applyOptimisticNoteToCache"
  | "applyQueuedAnnotationSaveOptimisticState"
  | "applySavedUnsavedReferenceEntities"
  | "beginTabBlocking"
  | "bgModules"
  | "buildOptimisticNoteEntity"
  | "buildReferencedContentUnsavedReferences"
  | "buildSelectorUnsavedReferences"
  | "collectReferencedSelectorsFromReferenceIds"
  | "endTabBlocking"
  | "ensureValidContext"
  | "executeSaveNoteToPageRequest"
  | "getSignal"
  | "getState"
  | "markOptimisticNotePersisted"
  | "plugins"
  | "services"
  | "setSharedState"
>;

/**
 * Queues the note saves: one save runs for each note at a time and the
 * latest edit waits. It also keeps the saves that failed in local storage
 * and retries them.
 */
export class GlobalUIAnnotationSaveQueueController {
  constructor(
    private readonly deps: GlobalUIAnnotationSaveQueueControllerDeps,
  ) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private key(ownerId: string, id: string) {
    return JSON.stringify([ownerId, id]);
  }

  private lastSubmittedAt = 0;
  private activeAnnotationSaveIds = new Set<AnnotationEntity["id"]>();
  /** Counts the finished saves, so a slow draft read can see a newer save. */
  private finishedSaves = 0;
  private readonly lastFinishedSaves = new Map<string, number>();
  private queuedAnnotationSaves: Record<
    AnnotationEntity["id"],
    QueuedAnnotationSave | undefined
  > = {};

  async resolveOnboardingSubstepIdsForNoteSave(params: {
    newSelectors: ReferencedAnnotationSelector[];
    newReferenceContentIds: ContentEntity["id"][];
    targetContentId: ContentEntity["id"];
  }): Promise<OnboardingSubstepId[]> {
    const substepIds = resolveOnboardingSubstepIdsForPendingSelectors({
      newSelectors: params.newSelectors,
      getTargetUrl: (targetContentId) => {
        return this.state.contentEntities[targetContentId]?.url ?? null;
      },
    });

    if (substepIds.length > 0) {
      return substepIds;
    }

    const { currentUrl, isActiveOnboardingPage } =
      this.deps.plugins.onboarding.state;
    if (!currentUrl || !isActiveOnboardingPage) return [];
    const { resolveOnboardingFlowTargetFromUrl } =
      await import("@app/common/features/core/utils/onboarding/onboarding-flow");
    if (resolveOnboardingFlowTargetFromUrl(currentUrl) !== "web") return [];

    const hasReferencedWebHighlight = params.newReferenceContentIds.some(
      (referenceId) => {
        const entity = this.state.contentEntities[referenceId];

        return (
          entity?.type === "selector" &&
          entity.selector_type === "text_selector" &&
          entity.target_id === params.targetContentId
        );
      },
    );

    return hasReferencedWebHighlight ? ["annotation-web-highlight"] : [];
  }

  private async getUnsavedAnnotationSaveEntries(): Promise<
    UnsavedAnnotationSaveEntry[]
  > {
    const stored =
      (await this.deps.bgModules.globalUI.getUnsavedAnnotationSaves()) as UnsavedAnnotationSavesStorage | null;

    return Array.isArray(stored?.entries) ? stored.entries : [];
  }

  private readonly backupLock = Semaphore.makeUnsafe(1);

  private updateBackups(
    entry: UnsavedAnnotationSaveEntry,
    { remove = false, keepsPageData = false } = {},
  ): Effect.Effect<void, unknown> {
    return this.backupLock.withPermit(
      Effect.gen({ self: this }, function* () {
        const userId = entry.noteEntity.user_id;
        if (!userId) return yield* Effect.fail(new AccountChangedError());
        const current = yield* Effect.tryPromise({
          try: () => this.getUnsavedAnnotationSaveEntries(),
          catch: (error) => error,
        });
        const others = current.filter(
          (item) =>
            item.annotationId !== entry.annotationId ||
            item.noteEntity.user_id !== userId ||
            item.savedAt > entry.savedAt,
        );
        if (remove && others.length === current.length) return;
        const earlier = keepsPageData
          ? current.find(
              (item) =>
                item.annotationId === entry.annotationId &&
                item.noteEntity.user_id === userId,
            )
          : undefined;
        const stored = earlier
          ? withFullReferences(entry, earlier.unsavedReferences)
          : entry;
        yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.globalUI.setUnsavedAnnotationSaves({
              entries: remove ? others : [stored, ...others],
              change: {
                userId,
                annotationId: entry.annotationId,
                savedAt: entry.savedAt,
                remove,
              },
            }),
          catch: (error) => error,
        });
      }),
    );
  }

  /** `keepsPageData` keeps the full references of the earlier draft. */
  upsertUnsavedAnnotationSaveEntry(
    entry: UnsavedAnnotationSaveEntry,
    options?: { keepsPageData: boolean },
  ) {
    return this.updateBackups(entry, options);
  }

  removeUnsavedAnnotationSaveEntries(entry: UnsavedAnnotationSaveEntry) {
    return this.updateBackups(entry, { remove: true });
  }

  private applyUnsavedAnnotationSaveEntryToCache(
    entry: UnsavedAnnotationSaveEntry,
  ): void {
    const referenceCacheKey = entry.referenceCacheKey ?? entry.targetContentId;
    const cachedEntities: ExtGlobalUIState["contentEntities"] = {
      ...this.state.contentEntities,
    };

    for (const reference of entry.unsavedReferences) {
      if (!reference.entity || reference.entity.type === "selector") {
        continue;
      }
      cachedEntities[reference.clientReferenceId] = {
        ...reference.entity,
        unsaved: true,
      } as CachedContentEntity;
    }

    this.deps.setSharedState({
      contentEntities: cachedEntities,
    });

    this.deps.applyOptimisticNoteToCache({
      noteEntity: entry.noteEntity,
      targetContentId: referenceCacheKey,
      sourceContentId: entry.targetContentId,
      referenceIds:
        entry.relatedContentIds ??
        extractReferencesAndTagsFromTiptapJSON({
          content: entry.noteEntity.content,
        }).referenceContentIds,
      tagIds: entry.tag_ids,
    });
  }

  loadUnsavedAnnotationSavesFromLocalStorage = (): Promise<void> => {
    const signal = this.signal;
    const ownerId = this.state.user?.id;
    const finishedBeforeRead = this.finishedSaves;
    return Effect.runPromise(
      Effect.tryPromise({
        try: () => this.getUnsavedAnnotationSaveEntries(),
        catch: (error) => error,
      }).pipe(
        Effect.map((entries) => {
          if (!ownerId || signal.aborted || this.state.user?.id !== ownerId)
            return;
          for (const entry of entries) {
            const key = this.key(ownerId, entry.annotationId);
            if (
              entry.noteEntity.user_id === ownerId &&
              !this.activeAnnotationSaveIds.has(key) &&
              (this.lastFinishedSaves.get(key) ?? 0) <= finishedBeforeRead
            )
              this.applyUnsavedAnnotationSaveEntryToCache(entry);
          }
        }),
        failOnThrow,
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!signal.aborted)
              this.deps.services.logger.error(
                "Failed to load unsaved annotation saves",
                { error },
              );
          }),
        ),
      ),
    );
  };

  private reportRetryFailure(error: unknown) {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "global-ui-state:retry-note",
        errorClass: "red",
      },
    });
    this.deps.services.logger.error("Failed to retry unsaved annotation save", {
      error,
    });
  }

  retryUnsavedAnnotationSaves = (annotationIds?: AnnotationEntity["id"][]) => {
    const ownerId = this.state.user?.id;
    const signal = this.signal;
    return Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const succeeded: string[] = [];
        const failed: string[] = [];
        const entries = yield* Effect.tryPromise({
          try: () => this.getUnsavedAnnotationSaveEntries(),
          catch: (error) => error,
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => this.reportRetryFailure(error)),
          ),
        );
        for (const entry of entries) {
          const id = entry.annotationId;
          if (
            !ownerId ||
            this.state.user?.id !== ownerId ||
            entry.noteEntity.user_id !== ownerId ||
            (annotationIds && !annotationIds.includes(id)) ||
            this.activeAnnotationSaveIds.has(this.key(ownerId, id))
          )
            continue;
          const key = this.key(ownerId, id);
          this.activeAnnotationSaveIds.add(key);
          const result = yield* Effect.result(
            Effect.gen({ self: this }, function* () {
              if (!(yield* this.hasDraftOf(entry))) return false;
              const save = yield* Effect.result(
                Effect.tryPromise({
                  // oxlint-disable-next-line architecture/logic-signal -- Rule W: the submitted retry survives view cleanup.
                  try: () =>
                    this.deps.bgModules.pageInteractions.saveAnnotationWithRelationships(
                      {
                        expectedUserId: ownerId,
                        retrySavedAt: entry.savedAt,
                        annotationId: id,
                        annotationMetadata: {
                          content: entry.noteEntity.content,
                          ...(entry.noteEntity.private === true
                            ? { private: true }
                            : {}),
                        },
                        unsavedReferences: entry.unsavedReferences,
                        relatedContentIds: entry.relatedContentIds,
                        publicToken: entry.publicToken,
                        sharedResourceId: entry.sharedResourceId,
                        tag_ids: entry.tag_ids,
                        isUpdate: entry.isUpdate,
                        waitForPersistence: true,
                      },
                    ),
                  catch: (error) => error,
                }),
              );
              if (Result.isFailure(save)) {
                // An automatic replay can save the note while this retry waits.
                const draft = yield* Effect.result(this.hasDraftOf(entry));
                if (Result.isSuccess(draft) && !draft.success) return false;
                return yield* Effect.fail(save.failure);
              }
              const saveResult = save.success;
              if (saveResult && "processingRequestId" in saveResult)
                return yield* Effect.fail(
                  new Error("The note save has not finished processing."),
                );
              yield* this.removeUnsavedAnnotationSaveEntries(entry);
              if (
                !signal.aborted &&
                this.state.user?.id === ownerId &&
                !this.queuedAnnotationSaves[key]
              ) {
                this.deps.applySavedUnsavedReferenceEntities({
                  saveResult,
                  unsavedReferences: entry.unsavedReferences,
                });
                this.deps.markOptimisticNotePersisted(id);
              }
              return true;
            }).pipe(failOnThrow, Effect.ensuring(this.finishSave(key))),
          );
          if (Result.isFailure(result)) {
            failed.push(id);
            this.reportRetryFailure(result.failure);
          } else if (result.success) succeeded.push(id);
        }
        return { succeeded, failed };
      }),
    );
  };

  private hasDraftOf({
    annotationId,
    noteEntity,
    savedAt,
  }: UnsavedAnnotationSaveEntry) {
    return Effect.map(
      Effect.tryPromise({
        try: () => this.getUnsavedAnnotationSaveEntries(),
        catch: (error) => error,
      }),
      (entries) =>
        entries.some(
          (item) =>
            item.annotationId === annotationId &&
            item.noteEntity.user_id === noteEntity.user_id &&
            item.savedAt === savedAt,
        ),
    );
  }

  private enqueueLatestAnnotationSave(
    noteId: AnnotationEntity["id"],
    request: SaveNoteToPageRequest,
  ): Promise<SaveNoteToPageResult> {
    const key = this.key(request.ownerId, noteId);
    const previousQueuedSave = this.queuedAnnotationSaves[key];
    if (previousQueuedSave) {
      previousQueuedSave.resolve(noteId);
    } else {
      this.deps.beginTabBlocking();
    }

    return new Promise((resolve, reject) => {
      this.queuedAnnotationSaves[key] = {
        request,
        resolve,
        reject,
      };
    });
  }

  private finishSave(id: string): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      this.activeAnnotationSaveIds.delete(id);
      this.lastFinishedSaves.set(id, ++this.finishedSaves);
      const queued = this.queuedAnnotationSaves[id];
      if (!queued) return;
      delete this.queuedAnnotationSaves[id];
      this.deps.endTabBlocking();
      const result = yield* Effect.result(
        this.runAnnotationSaveRequest(queued.request),
      );
      if (Result.isFailure(result)) queued.reject(result.failure);
      else queued.resolve(result.success);
    });
  }

  saveNoteToPage = async (
    note: JSONContent,
    targetContentId: ContentEntity["id"],
    pregeneratedId?: AnnotationEntity["id"],
    isUpdate?: boolean,
    options?: SaveNoteToPageOptions,
  ): Promise<SaveNoteToPageResult> => {
    if (!this.deps.ensureValidContext()) {
      return;
    }
    const normalizedNote =
      options?.skipAutoSourceReference === true ||
      annotationReferencesSelectorTargetingContent(this.state, {
        note,
        targetContentId,
      })
        ? note
        : ensureLeadingAnnotationSourceReference({
            note,
            targetContentId,
            targetEntity: resolveCachedContentEntityByAnyId(
              this.state,
              targetContentId,
            ),
          });

    const ownerId = this.state.user?.id;
    if (!ownerId) throw new AccountChangedError();
    const signal = this.signal;
    this.lastSubmittedAt = Math.max(Date.now(), this.lastSubmittedAt + 1);
    const request: SaveNoteToPageRequest = {
      ownerId,
      submittedAt: this.lastSubmittedAt,
      isCurrent: () =>
        !signal.aborted &&
        this.state.user?.id === ownerId &&
        (!pregeneratedId ||
          !this.queuedAnnotationSaves[this.key(ownerId, pregeneratedId)]),
      note: normalizedNote,
      targetContentId,
      pregeneratedId,
      isUpdate,
      options,
    };

    if (
      pregeneratedId != null &&
      this.activeAnnotationSaveIds.has(this.key(ownerId, pregeneratedId))
    ) {
      const draft = captureNoteDraft(this.deps, request, pregeneratedId);
      this.deps.applyQueuedAnnotationSaveOptimisticState(
        request,
        pregeneratedId,
      );
      return this.enqueueLatestAnnotationSave(pregeneratedId, {
        ...request,
        draft,
      });
    }

    return Effect.runPromise(this.runAnnotationSaveRequest(request));
  };

  private runAnnotationSaveRequest(
    request: SaveNoteToPageRequest,
  ): Effect.Effect<SaveNoteToPageResult, unknown> {
    const id =
      request.pregeneratedId == null
        ? undefined
        : this.key(request.ownerId, request.pregeneratedId);
    if (id != null) this.activeAnnotationSaveIds.add(id);
    // A step that throws must also end the save, so that the next one starts.
    const write = failOnThrow(this.deps.executeSaveNoteToPageRequest(request));
    return id == null
      ? write
      : write.pipe(Effect.ensuring(this.finishSave(id)));
  }
}
