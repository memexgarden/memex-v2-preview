import { Effect, Result } from "effect";
import {
  getCanonicalSaveContentEntityId,
  getUnsavedContentEntitySaveData,
  isSavedCurrentContentEntity,
  type ContentEntitySaveProcessParams,
  type RuntimeSaveContentEntity,
} from "../utils/content-entity-save";
import type { SavedContentEntityWithJob } from "@/features/page-interactions/logic/types";
import { trackAccount } from "@/features/core/utils/track-account";
import type { ExtGlobalUIState } from "../types";
import { isSaveCreditsErrorCode } from "@app/common/features/core/utils/billing/save-credits-error-code";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  filterContentEntityReferences,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import { resolveCurrentContentEntity } from "./content-entity-cache";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIPageSaveControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addContentEntitiesToCache"
  | "bgModules"
  | "closedViewUpdates"
  | "emitSharedEvent"
  | "getExternalCurrentPage"
  | "getState"
  | "reportContentProcessingError"
  | "saveCurrentPage"
  | "setSharedState"
  | "showOutOfCreditsOverlay"
  | "trackSavedContentProcessing"
>;

const attempt = <A>(run: () => A | Promise<A>) =>
  Effect.tryPromise({ try: async () => run(), catch: (error) => error });

function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const errorCode = (error as { errorCode?: unknown }).errorCode;
  return typeof errorCode === "string" ? errorCode : undefined;
}

/**
 * Saves and deletes content entities with an optimistic cache update, and
 * rolls the cache back when the request fails.
 */
export class GlobalUIPageSaveController {
  constructor(private readonly deps: GlobalUIPageSaveControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  setEntitySaving(entityId: string, saving: boolean): void {
    const current = this.state.savingContentEntityIds;
    if (saving) {
      if (current[entityId] === true) return;
      this.deps.setSharedState({
        savingContentEntityIds: {
          ...current,
          [entityId]: true,
        },
      });
      return;
    }
    if (!(entityId in current)) return;
    const next = { ...current };
    delete next[entityId];
    this.deps.setSharedState({ savingContentEntityIds: next });
  }

  runContentEntitySaveProcess = (
    params: ContentEntitySaveProcessParams,
  ): Promise<ContentEntity> => Effect.runPromise(this.saveEntity(params));

  private saveEntity(
    params: ContentEntitySaveProcessParams,
  ): Effect.Effect<ContentEntity, unknown> {
    const optimisticEntity = params.optimisticEntity ?? {
      ...params.sourceEntity,
      unsaved: false,
    };
    const userId = this.state.user?.id;
    // The save finishes for the account that started it. Its result must not
    // reach the cache of the next account.
    const accountChanged = () =>
      userId !== undefined && this.state.user?.id !== userId;

    const completeSave = (entity: ContentEntity) =>
      Effect.gen({ self: this }, function* () {
        const savedEntity = { ...entity, unsaved: false } as ContentEntity;
        if (accountChanged()) return savedEntity;
        const relatedEntities =
          (
            savedEntity as ContentEntity & {
              entities?: ContentEntity[];
            }
          ).entities?.filter((entity) => entity.id !== savedEntity.id) ?? [];

        this.deps.addContentEntitiesToCache([savedEntity]);
        if (relatedEntities.length > 0) {
          this.deps.addContentEntitiesToCache(relatedEntities);
        }
        this.deps.emitSharedEvent({
          type: "entityUpdated",
          entity: savedEntity,
        });
        yield* attempt(() =>
          params.onSuccess?.({
            sourceEntity: params.sourceEntity,
            savedEntity,
            relatedEntities,
          }),
        );
        return savedEntity;
      });

    const failSave = (error: unknown) =>
      Effect.gen({ self: this }, function* () {
        if (accountChanged()) {
          this.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "global-ui-state:content-save",
              errorClass: "red",
            },
          });
          return;
        }
        const optimisticSavedContentEntityIds = new Set(
          this.state.optimisticSavedContentEntityIds,
        );
        optimisticSavedContentEntityIds.delete(params.sourceEntity.id);
        optimisticSavedContentEntityIds.delete(optimisticEntity.id);
        this.deps.setSharedState({ optimisticSavedContentEntityIds });
        if (params.rollbackEntity) {
          this.deps.addContentEntitiesToCache([params.rollbackEntity]);
          this.deps.emitSharedEvent({
            type: "entityUpdated",
            entity: params.rollbackEntity,
          });
        }
        yield* attempt(() =>
          params.onFailure?.({
            sourceEntity: params.sourceEntity,
            error,
            rollbackEntity: params.rollbackEntity,
          }),
        );
        if (isSaveCreditsErrorCode(getErrorCode(error))) {
          this.deps.showOutOfCreditsOverlay();
        }
      });

    return Effect.gen({ self: this }, function* () {
      this.deps.addContentEntitiesToCache([optimisticEntity]);
      this.deps.emitSharedEvent({
        type: "entityUpdated",
        entity: optimisticEntity,
      });
      return yield* Effect.gen({ self: this }, function* () {
        const result = yield* attempt(() => params.saveOperation());
        if (!("processingRequestId" in result))
          return yield* completeSave(result);
        const acceptedEntity: SavedContentEntityWithJob = {
          ...optimisticEntity,
          jobId: result.processingRequestId,
        };
        if (accountChanged()) return acceptedEntity;
        this.deps.addContentEntitiesToCache([acceptedEntity]);
        this.deps.emitSharedEvent({
          type: "entityUpdated",
          entity: acceptedEntity,
        });
        this.deps.trackSavedContentProcessing(acceptedEntity, {
          onSaved: (entity) => Effect.runPromise(completeSave(entity)),
          onFailed: (error) => Effect.runPromise(failSave(error)),
          settled: false,
        });
        return acceptedEntity;
      }).pipe(
        // A step that throws after the answer must also roll the page back.
        Effect.catchDefect((defect) => Effect.fail(defect)),
        Effect.tapError(failSave),
      );
    });
  }

  saveUnsavedContentEntity = async (
    entity: ContentEntity,
    options: { waitForFetch?: boolean } = {},
  ): Promise<ContentEntity | undefined> => {
    if ((entity as RuntimeSaveContentEntity).unsaved !== true) {
      return undefined;
    }

    const expectedUserId = this.state.user?.id;
    const saveData = getUnsavedContentEntitySaveData(entity);
    const optimisticEntity = {
      ...saveData,
      id: saveData.id ?? getCanonicalSaveContentEntityId(entity),
      unsaved: false,
    } as ContentEntity;

    return this.runContentEntitySaveProcess({
      sourceEntity: entity,
      optimisticEntity,
      rollbackEntity: entity,
      saveOperation: () =>
        this.deps.bgModules.pageInteractions.saveContentEntity({
          data: saveData,
          ...(options.waitForFetch ? { waitForFetch: true } : {}),
          expectedUserId,
        }),
    });
  };

  savePage = (): Promise<boolean> => Effect.runPromise(this.savePageEffect());

  private savePageEffect(): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (this.state.pageReadyForStorageOps !== true) {
        return false;
      }

      if (isSavedCurrentContentEntity(this.state)) {
        return false;
      }

      const isSameAccount = trackAccount(() => this.state);
      const currentContentEntityId = resolveCurrentContentEntity(
        this.state,
      )?.id;

      if (currentContentEntityId) {
        this.deps.setSharedState({
          optimisticSavedContentEntityIds: new Set([
            ...this.state.optimisticSavedContentEntityIds,
            currentContentEntityId,
          ]),
        });
      }

      yield* attempt(() => {
        const externalCurrentPage = this.deps.getExternalCurrentPage();
        return externalCurrentPage
          ? externalCurrentPage.saveCurrentPage()
          : this.deps.saveCurrentPage();
      }).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            if (!currentContentEntityId) return;
            this.deps.closedViewUpdates.apply(() =>
              this.clearOptimisticSavedContentEntityIds([
                currentContentEntityId,
              ]),
            );
          }),
        ),
      );
      // The page in the state can belong to the next account now.
      return isSameAccount() && isSavedCurrentContentEntity(this.state);
    });
  }

  clearOptimisticSavedContentEntityIds = (ids: Iterable<string>): void => {
    const optimisticSavedContentEntityIds = new Set(
      this.state.optimisticSavedContentEntityIds,
    );

    for (const id of ids) {
      optimisticSavedContentEntityIds.delete(id);
    }

    this.deps.setSharedState({ optimisticSavedContentEntityIds });
  };

  stageCurrentPageDelete = (): boolean => {
    if (this.state.pageReadyForStorageOps !== true) {
      return false;
    }

    const currentContentEntity = resolveCurrentContentEntity(this.state);
    const currentContentEntityId =
      currentContentEntity?.id ?? this.state.currentContentEntity;

    if (!currentContentEntityId) {
      return false;
    }

    this.deps.setSharedState({
      pendingDeleteContentEntityId: currentContentEntityId,
      showDeletePageConfirmation: false,
      deletePageState: "pristine",
    });
    return true;
  };

  showDeletePageConfirmation = (): boolean => {
    if (!this.state.pendingDeleteContentEntityId) {
      return this.stageCurrentPageDelete();
    }

    this.deps.setSharedState({
      showDeletePageConfirmation: true,
      deletePageState: "pristine",
    });
    return true;
  };

  cancelPageDelete = (): void => {
    if (this.state.deletePageState === "running") {
      return;
    }

    this.deps.setSharedState({
      pendingDeleteContentEntityId: undefined,
      showDeletePageConfirmation: false,
      deletePageState: "pristine",
    });
  };

  confirmPageDelete = (): Promise<boolean> =>
    Effect.runPromise(this.deletePendingPage());

  private deletePendingPage(): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      const pageId = this.state.pendingDeleteContentEntityId;
      if (!pageId || this.state.deletePageState === "running") {
        return false;
      }

      const accountIsSame = trackAccount(() => this.state);
      const expectedUserId = this.state.user?.id;
      this.deps.setSharedState({ deletePageState: "running" });
      const pageIds = new Set([pageId]);
      for (const [key, entity] of Object.entries(this.state.contentEntities)) {
        if (entity.id === pageId) {
          pageIds.add(key);
        }
      }

      const result = yield* attempt(() =>
        this.deps.bgModules.pageInteractions.deletePage({
          pageId,
          expectedUserId,
        }),
      ).pipe(Effect.result);
      const isDeleted = Result.isSuccess(result);
      if (Result.isFailure(result)) {
        this.deps.reportContentProcessingError(result.failure, "delete-page");
      }

      const isSameAccount = accountIsSame();
      this.deps.closedViewUpdates.apply(() => {
        if (isDeleted && isSameAccount) {
          this.removeDeletedPageFromCache(pageIds);
        }
        // The dialog can ask about another page now.
        if (this.state.pendingDeleteContentEntityId !== pageId) return;
        this.deps.setSharedState(
          isDeleted || !isSameAccount
            ? {
                pendingDeleteContentEntityId: undefined,
                showDeletePageConfirmation: false,
                deletePageState: "pristine",
              }
            : { deletePageState: "error" },
        );
      });
      if (Result.isFailure(result) && isSameAccount) {
        const { failure } = result;
        this.deps.emitSharedEvent({
          type: "showError",
          errorCategory: "red",
          message:
            "Error deleting page: " +
            (failure instanceof Error ? failure.message : String(failure)),
        });
      }
      return isDeleted;
    }).pipe(Effect.uninterruptible);
  }

  private removeDeletedPageFromCache(pageIds: ReadonlySet<string>): void {
    const contentEntities = { ...this.state.contentEntities };
    const referencesByContentEntityId: ExtGlobalUIState["referencesByContentEntityId"] =
      {
        ...this.state.referencesByContentEntityId,
      };

    const noteIds = new Set<string>();
    for (const candidatePageId of pageIds) {
      const refs = referencesByContentEntityId[candidatePageId];
      for (const referencedId of getContentEntityReferenceIds(
        refs?.contentEntityIds,
      )) {
        if (contentEntities[referencedId]?.type === "annotation") {
          noteIds.add(referencedId);
        }
      }
    }

    const selectorIds = new Set<string>();
    for (const noteId of noteIds) {
      const refs = referencesByContentEntityId[noteId];
      for (const referencedId of getContentEntityReferenceIds(
        refs?.contentEntityIds,
      )) {
        if (contentEntities[referencedId]?.type === "selector") {
          selectorIds.add(referencedId);
        }
      }
    }

    const deletedIds = new Set<string>([
      ...pageIds,
      ...noteIds,
      ...selectorIds,
    ]);

    for (const deletedId of deletedIds) {
      delete contentEntities[deletedId];
      delete referencesByContentEntityId[deletedId];
    }

    for (const [contentId, refs] of Object.entries(
      referencesByContentEntityId,
    )) {
      referencesByContentEntityId[contentId] = {
        contentEntityIds: filterContentEntityReferences(
          refs.contentEntityIds,
          (reference) => !deletedIds.has(reference.id),
        ),
        tagIds: refs.tagIds,
      };
    }

    const optimisticSavedContentEntityIds = new Set(
      this.state.optimisticSavedContentEntityIds,
    );
    for (const deletedId of deletedIds) {
      optimisticSavedContentEntityIds.delete(deletedId);
    }

    this.deps.setSharedState({
      contentEntities,
      referencesByContentEntityId,
      optimisticSavedContentEntityIds,
      ...(pageIds.has(this.state.currentContentEntity ?? "")
        ? { currentContentEntity: undefined }
        : {}),
    });
  }
}
