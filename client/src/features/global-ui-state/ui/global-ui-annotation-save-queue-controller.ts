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

  private activeAnnotationSaveIds = new Set<AnnotationEntity["id"]>();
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

  private async setUnsavedAnnotationSaveEntries(
    entries: UnsavedAnnotationSaveEntry[],
  ): Promise<void> {
    if (entries.length === 0) {
      await this.deps.bgModules.globalUI.clearUnsavedAnnotationSaves();
    } else {
      await this.deps.bgModules.globalUI.setUnsavedAnnotationSaves({
        entries,
      });
    }
  }

  async upsertUnsavedAnnotationSaveEntry(
    entry: UnsavedAnnotationSaveEntry,
  ): Promise<void> {
    const entries = await this.getUnsavedAnnotationSaveEntries();
    const nextEntries = [
      entry,
      ...entries.filter(
        (existing) => existing.annotationId !== entry.annotationId,
      ),
    ];
    await this.setUnsavedAnnotationSaveEntries(nextEntries);
  }

  async removeUnsavedAnnotationSaveEntries(
    annotationIds: AnnotationEntity["id"][],
  ): Promise<void> {
    if (annotationIds.length === 0) {
      return;
    }

    const annotationIdSet = new Set(annotationIds);
    const entries = await this.getUnsavedAnnotationSaveEntries();
    await this.setUnsavedAnnotationSaveEntries(
      entries.filter((entry) => !annotationIdSet.has(entry.annotationId)),
    );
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

  loadUnsavedAnnotationSavesFromLocalStorage = async (): Promise<void> => {
    const signal = this.signal;
    try {
      const entries = await this.getUnsavedAnnotationSaveEntries();
      for (const entry of entries) {
        this.applyUnsavedAnnotationSaveEntryToCache(entry);
      }
    } catch (error) {
      if (signal.aborted) return;
      this.deps.services.logger.error(
        "Failed to load unsaved annotation saves",
        { error },
      );
    }
  };

  retryUnsavedAnnotationSaves = async (
    annotationIds?: AnnotationEntity["id"][],
  ): Promise<{
    succeeded: AnnotationEntity["id"][];
    failed: AnnotationEntity["id"][];
  }> => {
    const entries = await this.getUnsavedAnnotationSaveEntries();
    const requestedAnnotationIds =
      annotationIds != null ? new Set(annotationIds) : null;
    const retryEntries =
      requestedAnnotationIds == null
        ? entries
        : entries.filter((entry) =>
            requestedAnnotationIds.has(entry.annotationId),
          );
    const succeeded: AnnotationEntity["id"][] = [];
    const failed: AnnotationEntity["id"][] = [];

    for (const entry of retryEntries) {
      try {
        const saveResult =
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user asked to retry these unsaved notes, so the saves must finish after cleanup.
          await this.deps.bgModules.pageInteractions.saveAnnotationWithRelationships(
            {
              annotationId: entry.annotationId,
              annotationMetadata: {
                content: entry.noteEntity.content,
                ...(entry.noteEntity.private === true ? { private: true } : {}),
              },
              unsavedReferences: entry.unsavedReferences,
              relatedContentIds: entry.relatedContentIds,
              publicToken: entry.publicToken,
              sharedResourceId: entry.sharedResourceId,
              tag_ids: entry.tag_ids,
              isUpdate: entry.isUpdate,
              waitForPersistence: true,
            },
          );

        if (saveResult && "processingRequestId" in saveResult) {
          throw new Error("The note save has not finished processing.");
        }
        if (!this.signal.aborted) {
          this.deps.applySavedUnsavedReferenceEntities({
            saveResult,
            unsavedReferences: entry.unsavedReferences,
          });
          this.deps.markOptimisticNotePersisted(entry.annotationId);
        }
        succeeded.push(entry.annotationId);
      } catch (error) {
        failed.push(entry.annotationId);
        this.deps.services.logger.error(
          "Failed to retry unsaved annotation save",
          { error },
        );
      }
    }

    await this.removeUnsavedAnnotationSaveEntries(succeeded);
    return { succeeded, failed };
  };

  private enqueueLatestAnnotationSave(
    noteId: AnnotationEntity["id"],
    request: SaveNoteToPageRequest,
  ): Promise<SaveNoteToPageResult> {
    const previousQueuedSave = this.queuedAnnotationSaves[noteId];
    if (previousQueuedSave) {
      previousQueuedSave.resolve(noteId);
    } else {
      this.deps.beginTabBlocking();
    }

    return new Promise((resolve, reject) => {
      this.queuedAnnotationSaves[noteId] = {
        request,
        resolve,
        reject,
      };
    });
  }

  private drainQueuedAnnotationSave = async (
    noteId: AnnotationEntity["id"],
  ): Promise<void> => {
    const queuedSave = this.queuedAnnotationSaves[noteId];
    if (!queuedSave) {
      return;
    }

    delete this.queuedAnnotationSaves[noteId];
    this.deps.endTabBlocking();

    try {
      const savedNoteId = await this.runAnnotationSaveRequest(
        queuedSave.request,
      );
      queuedSave.resolve(savedNoteId);
    } catch (error) {
      queuedSave.reject(error);
    }
  };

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

    const request: SaveNoteToPageRequest = {
      note: normalizedNote,
      targetContentId,
      pregeneratedId,
      isUpdate,
      options,
    };

    if (
      pregeneratedId != null &&
      this.activeAnnotationSaveIds.has(pregeneratedId)
    ) {
      this.deps.applyQueuedAnnotationSaveOptimisticState(
        request,
        pregeneratedId,
      );
      return this.enqueueLatestAnnotationSave(pregeneratedId, request);
    }

    return this.runAnnotationSaveRequest(request);
  };

  private runAnnotationSaveRequest = async (
    request: SaveNoteToPageRequest,
  ): Promise<SaveNoteToPageResult> => {
    const activeSaveId = request.pregeneratedId;
    if (activeSaveId != null) {
      this.activeAnnotationSaveIds.add(activeSaveId);
    }

    try {
      return await this.deps.executeSaveNoteToPageRequest(request);
    } finally {
      if (activeSaveId != null) {
        this.activeAnnotationSaveIds.delete(activeSaveId);
        await this.drainQueuedAnnotationSave(activeSaveId);
      }
    }
  };
}
