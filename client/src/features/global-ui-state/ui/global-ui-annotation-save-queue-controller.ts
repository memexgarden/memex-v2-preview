import { Deferred, Effect, Result, Semaphore } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { waitForStoredNote } from "@/features/core/utils/stored-note-wait";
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
  | "bgModules"
  | "buildOptimisticNoteEntity"
  | "buildReferencedContentUnsavedReferences"
  | "buildSelectorUnsavedReferences"
  | "collectReferencedSelectorsFromReferenceIds"
  | "ensureValidContext"
  | "executeSaveNoteToPageRequest"
  | "getSignal"
  | "getState"
  | "holdTab"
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
  /** Active saves that no editor waits for. */
  private readonly slowSaves = new Set<string>();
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
              if (saveResult && "processingRequestId" in saveResult) {
                yield* this.releaseEditsBehind(key);
                yield* waitForStoredNote(
                  this.deps.bgModules.pageInteractions,
                  saveResult.processingRequestId,
                );
              }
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
    answer: QueuedAnnotationSave["answer"],
  ): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const key = this.key(request.ownerId, noteId);
      const previous = this.queuedAnnotationSaves[key];
      const releaseTab = this.deps.holdTab();
      this.queuedAnnotationSaves[key] = { request, answer, releaseTab };
      if (previous) {
        previous.releaseTab();
        yield* Deferred.succeed(previous.answer, noteId);
      }
      if (this.slowSaves.has(key)) yield* this.keepWaitingDraft(key);
    });
  }

  /**
   * Keeps the text of a slow save on this device. The mark shows the note with
   * its retry button when the tab closes before the save ends.
   */
  keepDraftOfSlowSave(
    entry: UnsavedAnnotationSaveEntry,
    options?: { keepsPageData: boolean },
  ): Effect.Effect<boolean> {
    return this.updateBackups(
      { ...entry, noteEntity: { ...entry.noteEntity, localSaveFailed: true } },
      options,
    ).pipe(Effect.isSuccess);
  }

  /** The active save is slow, so the edits behind it wait on this device. */
  private releaseEditsBehind(key: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.slowSaves.add(key);
      return this.keepWaitingDraft(key);
    });
  }

  /** An edit behind a slow save does not hold its editor or the tab either. */
  private keepWaitingDraft(key: string): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const waiting = this.queuedAnnotationSaves[key];
      const draft = waiting?.request.draft;
      if (!draft) return;
      if (!(yield* this.keepDraftOfSlowSave(draft, { keepsPageData: true })))
        return;
      waiting.releaseTab();
      yield* Deferred.succeed(waiting.answer, draft.annotationId);
    });
  }

  private finishSave(id: string): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      this.activeAnnotationSaveIds.delete(id);
      this.slowSaves.delete(id);
      this.lastFinishedSaves.set(id, ++this.finishedSaves);
      const queued = this.queuedAnnotationSaves[id];
      if (!queued) return;
      delete this.queuedAnnotationSaves[id];
      queued.releaseTab();
      const exit = yield* Effect.exit(
        this.runAnnotationSaveRequest(queued.request),
      );
      yield* Deferred.done(queued.answer, exit);
    });
  }

  /**
   * Ends when the server has stored the note. A save with a new page or a video
   * range can take minutes, so it ends when a local copy of the text is stored.
   * It then continues, and a failure keeps the copy and shows a message.
   */
  saveNoteToPage = (
    note: JSONContent,
    targetContentId: ContentEntity["id"],
    pregeneratedId?: AnnotationEntity["id"],
    isUpdate?: boolean,
    options?: SaveNoteToPageOptions,
  ): Promise<SaveNoteToPageResult> =>
    runBoundaryEffect(
      this.saveNote({
        note,
        targetContentId,
        pregeneratedId,
        isUpdate,
        options,
      }),
    );

  private saveNote({
    note,
    targetContentId,
    pregeneratedId,
    isUpdate,
    options,
  }: Pick<
    SaveNoteToPageRequest,
    "note" | "targetContentId" | "pregeneratedId" | "isUpdate" | "options"
  >): Effect.Effect<SaveNoteToPageResult, unknown> {
    return Effect.gen({ self: this }, function* () {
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
      if (!ownerId) return yield* Effect.fail(new AccountChangedError());
      const signal = this.signal;
      this.lastSubmittedAt = Math.max(Date.now(), this.lastSubmittedAt + 1);
      const key =
        pregeneratedId == null ? undefined : this.key(ownerId, pregeneratedId);
      const answer = yield* Deferred.make<SaveNoteToPageResult, unknown>();
      const request: SaveNoteToPageRequest = {
        ownerId,
        submittedAt: this.lastSubmittedAt,
        isCurrent: () =>
          !signal.aborted &&
          this.state.user?.id === ownerId &&
          (key == null || !this.queuedAnnotationSaves[key]),
        onDraftKept: (noteId) =>
          Deferred.succeed(answer, noteId).pipe(
            Effect.andThen(
              key == null ? Effect.void : this.releaseEditsBehind(key),
            ),
          ),
        note: normalizedNote,
        targetContentId,
        pregeneratedId,
        isUpdate,
        options,
      };

      if (
        key != null &&
        pregeneratedId != null &&
        this.activeAnnotationSaveIds.has(key)
      ) {
        const draft = captureNoteDraft(this.deps, request, pregeneratedId);
        this.deps.applyQueuedAnnotationSaveOptimisticState(
          request,
          pregeneratedId,
        );
        yield* this.enqueueLatestAnnotationSave(
          pregeneratedId,
          { ...request, draft },
          answer,
        );
      } else {
        // The accepted save outlives its caller, which can have an answer already.
        yield* this.runAnnotationSaveRequest(request).pipe(
          Effect.onExit((exit) => Deferred.done(answer, exit)),
          Effect.forkDetach({ startImmediately: true, uninterruptible: true }),
        );
      }
      return yield* Deferred.await(answer);
    });
  }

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
