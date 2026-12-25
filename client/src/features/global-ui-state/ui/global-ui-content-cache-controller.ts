import { Effect } from "effect";
import {
  cacheRead,
  runCacheRead,
  startCacheRead,
  type PendingCacheRead,
} from "@/features/core/utils/cache-read";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtGlobalUIState } from "../types";
import type {
  AnnotationEntity,
  ContentEntity,
  ContentReferences,
  ImageContentEntity,
  ContentEntityReference,
} from "@app/common/features/page-interactions/types";
import {
  mergeContentEntityReferences,
  toContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import type { TagsGlobalLogicPluginState } from "@/features/tag-picker/types";
import { keepUnchangedCacheEntries } from "./cache-equality";
import {
  getReferenceCacheKeysForEntity,
  getCachedReferencesForEntity,
  normalizeReferenceIdsForCache,
  getAnnotationReferenceIds,
  mergeFetchedReferencesWithOptimisticLocalState,
  mergeFetchedReferenceObjectsWithOptimisticLocalState,
  normalizeContentEntityReferencesForCache,
  buildContentEntityCacheEntries,
  mergeFetchedContentEntityForCache,
} from "../utils/content-reference-cache";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIContentCacheControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "cachePublicUserProfiles"
  | "confirmAnnotationRead"
  | "deletedContent"
  | "ensureValidContext"
  | "getRootReferencesFromContentReferences"
  | "getSignal"
  | "getState"
  | "loadUnsavedAnnotationSavesFromLocalStorage"
  | "plugins"
  | "reportContentProcessingError"
  | "setSharedState"
>;

/**
 * Writes content entities and their references into the global content cache
 * for BaseGlobalUILogic, and hydrates annotation references that the cache
 * does not have. The Logic owns the state; this part changes it through its
 * host.
 */
export class GlobalUIContentCacheController {
  constructor(private readonly deps: GlobalUIContentCacheControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private pendingAnnotationReferenceHydrations = new Map<
    AnnotationEntity["id"],
    PendingCacheRead<void> & { token?: string }
  >();

  cancelPendingReads(): void {
    for (const read of this.pendingAnnotationReferenceHydrations.values())
      read.cancel();
    this.pendingAnnotationReferenceHydrations.clear();
  }

  hydrateAnnotationReferencesIntoCache = (
    annotationIds: AnnotationEntity["id"][],
    viewer?: AbortSignal,
  ): Promise<void> => {
    if (!this.deps.ensureValidContext()) return Promise.resolve();
    return runCacheRead(
      Effect.forEach(
        [...new Set(annotationIds)].filter(Boolean),
        (id) => cacheRead(() => this.hydrateAnnotationReferenceIntoCache(id)),
        { concurrency: "unbounded", discard: true },
      ),
      viewer,
    );
  };

  private hydrateAnnotationReferenceIntoCache(
    annotationId: AnnotationEntity["id"],
  ): Promise<void> {
    const pending = this.pendingAnnotationReferenceHydrations;
    const token = this.state.publicTokenByContentEntityId[annotationId];
    const existing = pending.get(annotationId);
    if (existing && existing.token === token) return existing.promise;
    existing?.cancel();

    const cachedAnnotation = this.state.contentEntities[annotationId];
    if (cachedAnnotation?.type === "annotation") {
      const cachedReferenceIds = getAnnotationReferenceIds(
        this.state,
        cachedAnnotation,
      ).filter((referenceId) => referenceId !== annotationId);

      if (
        cachedReferenceIds.length > 0 &&
        cachedReferenceIds.every(
          (referenceId) => this.state.contentEntities[referenceId],
        )
      ) {
        const mergedContentEntityIds =
          mergeFetchedReferencesWithOptimisticLocalState(
            this.state,
            annotationId,
            cachedReferenceIds,
          );
        const annotationTagIds =
          getCachedReferencesForEntity(this.state, annotationId)?.tagIds ??
          cachedAnnotation.tag_ids ??
          [];

        this.deps.setSharedState({
          referencesByContentEntityId: {
            ...this.state.referencesByContentEntityId,
            [annotationId]: {
              contentEntityIds: mergedContentEntityIds,
              tagIds: annotationTagIds,
            },
          },
        });
        return Promise.resolve();
      }
    }

    const isCurrent = () =>
      pending.get(annotationId) === read &&
      this.state.publicTokenByContentEntityId[annotationId] === token;
    const startedAt = this.deps.deletedContent.startRead();
    const work = cacheRead(() =>
      this.deps.bgModules.pageInteractions.getReferencedContentForContentId({
        contentId: annotationId,
        publicToken: token,
      }),
    ).pipe(
      Effect.map((read) => {
        if (!isCurrent()) return;
        const { references } = this.deps.deletedContent.removeFrom(
          { references: read },
          startedAt,
        );
        const contentEntities: ExtGlobalUIState["contentEntities"] = {
          ...this.state.contentEntities,
          ...Object.fromEntries(
            buildContentEntityCacheEntries(references.contentEntities),
          ),
        };

        const nextTagEntities: TagsGlobalLogicPluginState["tagEntities"] = {
          ...(this.deps.plugins.tags.state.tagEntities ?? {}),
          ...Object.fromEntries(
            references.tagEntities.map((tag) => [tag.id, tag]),
          ),
        };

        const fetchedContentEntityIds = normalizeReferenceIdsForCache(
          this.state,
          references.contentEntities.map((entity) => entity.id),
          references.contentEntities,
        );
        const mergedContentEntityIds =
          mergeFetchedReferencesWithOptimisticLocalState(
            this.state,
            annotationId,
            fetchedContentEntityIds,
          );
        const nextCachedAnnotation = this.state.contentEntities[annotationId];
        const annotationTagIds =
          nextCachedAnnotation?.type === "annotation"
            ? (nextCachedAnnotation.tag_ids ?? [])
            : (getCachedReferencesForEntity(this.state, annotationId)?.tagIds ??
              []);

        this.deps.plugins.tags.cacheTagEntities(Object.values(nextTagEntities));
        if (!isCurrent()) return;
        this.deps.setSharedState({
          contentEntities,
          referencesByContentEntityId: {
            ...this.state.referencesByContentEntityId,
            [annotationId]: {
              contentEntityIds: mergedContentEntityIds,
              tagIds: annotationTagIds,
            },
          },
        });
      }),
      Effect.catch((error) =>
        Effect.sync(() => {
          if (!isCurrent()) return;
          this.deps.reportContentProcessingError(
            error,
            "global-ui-state:annotation-references",
          );
          this.deps.setSharedState({
            notesLoadStateByContentEntityId: {
              ...this.state.notesLoadStateByContentEntityId,
              [annotationId]: "error",
            },
          });
        }),
      ),
    );
    const read: PendingCacheRead<void> & { token?: string } = {
      ...startCacheRead(work, this.signal),
      token,
    };
    pending.set(annotationId, read);
    read.promise = read.promise.finally(() => {
      if (pending.get(annotationId) === read) pending.delete(annotationId);
    });
    return read.promise;
  }

  replaceContentEntityCache = (
    contentEntities: ExtGlobalUIState["contentEntities"],
    referencesByContentEntityId?: ExtGlobalUIState["referencesByContentEntityId"],
    deletedIds: Iterable<string> = [],
  ): void => {
    this.deps.deletedContent.finishDelete(deletedIds);
    this.cancelPendingReads();
    this.deps.setSharedState({
      contentEntities,
      ...(referencesByContentEntityId ? { referencesByContentEntityId } : {}),
    });
  };

  addTempImageContentToCache = (params: {
    imageId: string;
    dataUrl: string;
    description?: string;
  }) => {
    this.deps.setSharedState({
      contentEntities: {
        ...this.state.contentEntities,
        [params.imageId]: {
          id: params.imageId,
          type: "image",
          userId: this.state.user?.id || "",
          originalUrl: params.dataUrl,
          description: params.description ?? "",
          tag_ids: [],
          created_at: Date.now(),
          updated_at: Date.now(),
        } as ImageContentEntity,
      },
    });
  };

  mergeReferencesByContentEntityId = (
    referencesByContentEntityId: ExtGlobalUIState["referencesByContentEntityId"],
  ) => {
    if (!this.deps.ensureValidContext()) {
      return;
    }

    const nextReferencesByContentEntityId: ExtGlobalUIState["referencesByContentEntityId"] =
      {
        ...this.state.referencesByContentEntityId,
      };

    for (const [contentEntityId, references] of Object.entries(
      referencesByContentEntityId,
    )) {
      const previousReferences =
        nextReferencesByContentEntityId[contentEntityId];

      nextReferencesByContentEntityId[contentEntityId] = {
        contentEntityIds: mergeContentEntityReferences(
          previousReferences?.contentEntityIds,
          references.contentEntityIds,
        ),
        tagIds: Array.from(
          new Set([
            ...(previousReferences?.tagIds ?? []),
            ...references.tagIds,
          ]),
        ),
      };
    }

    this.deps.setSharedState({
      referencesByContentEntityId: keepUnchangedCacheEntries(
        this.state.referencesByContentEntityId,
        nextReferencesByContentEntityId,
      ).entries,
    });
  };

  mergeContentReferencesIntoCache(read: {
    /** From `deletedContent.startRead`, before the read. */
    startedAt: number;
    references: ContentReferences;
    referenceCacheKey?: string;
    rootReferenceIds?: string[];
    rootReferences?: ContentEntityReference[];
    loadStateKeys?: string[];
    mergeRootReferences?: boolean;
    preserveRootReferenceIds?: ReadonlySet<string>;
  }): AnnotationEntity["id"][] {
    const params = this.deps.deletedContent.removeFrom(read, read.startedAt);
    const { references } = params;
    const contentEntities: ExtGlobalUIState["contentEntities"] = {
      ...this.state.contentEntities,
    };
    let hasContentEntityChanges = false;
    for (const [cacheKey, entity] of buildContentEntityCacheEntries(
      references.contentEntities,
    )) {
      // A peer's copy of the page cannot determine our save status or tags.
      if (
        params.mergeRootReferences &&
        cacheKey === params.referenceCacheKey &&
        contentEntities[cacheKey]
      )
        continue;
      const mergedEntity = mergeFetchedContentEntityForCache({
        existing: contentEntities[cacheKey],
        fetched: entity as CachedContentEntity,
      });
      if (contentEntities[cacheKey] !== mergedEntity) {
        contentEntities[cacheKey] = mergedEntity;
        hasContentEntityChanges = true;
      }
    }

    const nextTagEntities: TagsGlobalLogicPluginState["tagEntities"] = {
      ...(this.deps.plugins.tags.state.tagEntities ?? {}),
      ...Object.fromEntries(references.tagEntities.map((t) => [t.id, t])),
    };
    const nextReferencesByContentEntityId: ExtGlobalUIState["referencesByContentEntityId"] =
      {
        ...this.state.referencesByContentEntityId,
      };

    if (params.referenceCacheKey) {
      const referenceCacheKeys = getReferenceCacheKeysForEntity(
        this.state,
        params.referenceCacheKey,
        contentEntities,
      );
      const fetchedRootReferences = normalizeContentEntityReferencesForCache(
        this.state,
        params.rootReferences ??
          references.referencesByContentEntityId?.[params.referenceCacheKey]
            ?.contentEntityIds ??
          toContentEntityReferences(
            normalizeReferenceIdsForCache(
              this.state,
              params.rootReferenceIds ??
                references.rootReferenceIds ??
                references.contentEntities.map((entity) => entity.id),
              references.contentEntities,
            ),
          ),
        references.contentEntities,
      );
      for (const referenceCacheKey of referenceCacheKeys) {
        const previousRootReferences =
          nextReferencesByContentEntityId[referenceCacheKey];
        nextReferencesByContentEntityId[referenceCacheKey] = {
          contentEntityIds: params.mergeRootReferences
            ? mergeContentEntityReferences(
                previousRootReferences?.contentEntityIds,
                fetchedRootReferences,
              )
            : mergeFetchedReferenceObjectsWithOptimisticLocalState(
                this.state,
                referenceCacheKey,
                fetchedRootReferences,
                params.preserveRootReferenceIds,
              ),
          tagIds: params.mergeRootReferences
            ? Array.from(
                new Set([
                  ...(previousRootReferences?.tagIds ?? []),
                  ...references.tagEntities.map((tag) => tag.id),
                ]),
              )
            : references.tagEntities.map((tag) => tag.id),
          relationshipCounts: previousRootReferences?.relationshipCounts,
        };
      }
    }

    for (const [contentEntityId, contentReferences] of Object.entries(
      references.referencesByContentEntityId ?? {},
    )) {
      // The root was already merged above. Replacing it here drops personal notes.
      if (
        params.mergeRootReferences &&
        contentEntityId === params.referenceCacheKey
      )
        continue;
      const normalizedReferences = normalizeContentEntityReferencesForCache(
        this.state,
        contentReferences.contentEntityIds,
        references.contentEntities,
      );

      const cached = getCachedReferencesForEntity(this.state, contentEntityId);
      nextReferencesByContentEntityId[contentEntityId] = {
        contentEntityIds: mergeFetchedReferenceObjectsWithOptimisticLocalState(
          this.state,
          contentEntityId,
          normalizedReferences,
        ),
        tagIds: cached?.tagIds ?? contentReferences.tagIds,
        relationshipCounts:
          references.relationshipCountsByContentEntityId?.[contentEntityId] ??
          cached?.relationshipCounts,
      };
    }

    for (const [contentEntityId, relationshipCounts] of Object.entries(
      references.relationshipCountsByContentEntityId ?? {},
    )) {
      const existingReferences =
        nextReferencesByContentEntityId[contentEntityId];
      nextReferencesByContentEntityId[contentEntityId] = {
        contentEntityIds: existingReferences?.contentEntityIds ?? [],
        tagIds: existingReferences?.tagIds ?? [],
        relationshipCounts,
      };
    }

    this.deps.cachePublicUserProfiles(references.userProfiles ?? []);

    this.deps.plugins.tags.cacheTagEntities(Object.values(nextTagEntities));
    const nextReferences = keepUnchangedCacheEntries(
      this.state.referencesByContentEntityId,
      nextReferencesByContentEntityId,
    );
    const hasLoadStateChanges =
      params.loadStateKeys?.some(
        (key) => this.state.notesLoadStateByContentEntityId[key] !== "success",
      ) === true;
    if (
      hasContentEntityChanges ||
      nextReferences.changed ||
      hasLoadStateChanges
    ) {
      const previousEntities = this.state.contentEntities;
      this.deps.setSharedState({
        ...(hasContentEntityChanges ? { contentEntities } : {}),
        ...(nextReferences.changed
          ? { referencesByContentEntityId: nextReferences.entries }
          : {}),
        ...(hasLoadStateChanges && params.loadStateKeys
          ? {
              notesLoadStateByContentEntityId: {
                ...this.state.notesLoadStateByContentEntityId,
                ...Object.fromEntries(
                  params.loadStateKeys.map((key) => [
                    key,
                    "success" as TaskState,
                  ]),
                ),
              },
            }
          : {}),
      });
      this.restoreReplacedEdits(previousEntities);
    }

    return references.contentEntities
      .filter(
        (entity): entity is AnnotationEntity => entity.type === "annotation",
      )
      .map((entity) => entity.id);
  }

  confirmReadAnnotations(params: {
    references: ContentReferences;
    contentId: ContentEntity["id"];
  }): void {
    for (const reference of this.deps.getRootReferencesFromContentReferences(
      params,
    )) {
      this.deps.confirmAnnotationRead(reference.id);
    }
  }

  /**
   * The server can have an older text of a note that waits for a retry. The
   * stored drafts decide, because another tab can have saved the note.
   */
  private restoreReplacedEdits(
    previous: ExtGlobalUIState["contentEntities"],
  ): void {
    const waitsForRetry = (entity: CachedContentEntity | undefined) =>
      entity != null && "localSaveFailed" in entity;
    const current = this.state.contentEntities;
    if (
      Object.entries(previous).some(
        ([id, entity]) => waitsForRetry(entity) && !waitsForRetry(current[id]),
      )
    )
      void this.deps.loadUnsavedAnnotationSavesFromLocalStorage();
  }

  addContentEntitiesToCache = (entities: ContentEntity[]) => {
    const existingContentEntities = this.state.contentEntities;
    const updatedContentEntities = { ...existingContentEntities } as Record<
      string,
      CachedContentEntity
    >;
    let hasChanges = false;

    buildContentEntityCacheEntries(entities).forEach(([cacheKey, entity]) => {
      const mergedEntity = mergeFetchedContentEntityForCache({
        existing: updatedContentEntities[cacheKey],
        fetched: entity,
      });
      if (updatedContentEntities[cacheKey] !== mergedEntity) {
        updatedContentEntities[cacheKey] = mergedEntity;
        hasChanges = true;
      }
    });

    if (hasChanges) {
      this.deps.setSharedState({ contentEntities: updatedContentEntities });
      this.restoreReplacedEdits(existingContentEntities);
    }
  };

  addContentEntitiesAndReferencesToCache = (params: {
    entities: ContentEntity[];
    referencesByContentEntityId: ExtGlobalUIState["referencesByContentEntityId"];
  }) => {
    const existingContentEntities = this.state.contentEntities;
    const updatedContentEntities = { ...existingContentEntities } as Record<
      string,
      CachedContentEntity
    >;
    let hasContentEntityChanges = false;

    buildContentEntityCacheEntries(params.entities).forEach(
      ([cacheKey, entity]) => {
        const mergedEntity = mergeFetchedContentEntityForCache({
          existing: updatedContentEntities[cacheKey],
          fetched: entity,
        });
        if (updatedContentEntities[cacheKey] !== mergedEntity) {
          updatedContentEntities[cacheKey] = mergedEntity;
          hasContentEntityChanges = true;
        }
      },
    );

    const references = keepUnchangedCacheEntries(
      this.state.referencesByContentEntityId,
      {
        ...this.state.referencesByContentEntityId,
        ...params.referencesByContentEntityId,
      },
    );
    if (!references.changed && !hasContentEntityChanges) {
      return;
    }
    this.deps.setSharedState({
      ...(references.changed
        ? { referencesByContentEntityId: references.entries }
        : {}),
      ...(hasContentEntityChanges
        ? { contentEntities: updatedContentEntities }
        : {}),
    });
    this.restoreReplacedEdits(existingContentEntities);
  };
}
