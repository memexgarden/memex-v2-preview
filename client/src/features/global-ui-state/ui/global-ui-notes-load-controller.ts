import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { Effect } from "effect";
import {
  cacheRead,
  startCacheRead,
  type PendingCacheRead,
} from "@/features/core/utils/cache-read";
import { combinePageNotes, loadPageNoteSourcesEffect } from "./page-note-load";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  AnnotationEntity,
  ContentReferences,
  ContentEntityReference,
} from "@app/common/features/page-interactions/types";
import {
  getContentEntityReferenceIds,
  mergeContentEntityReferences,
  toContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import { buildSharedNotesReferenceKey } from "@/features/sharing/types";
import {
  getReferenceCacheKeysForEntity,
  resolveCachedContentEntityByAnyId,
} from "../utils/content-reference-cache";
import {
  replacesNoteAccess,
  withoutNotesOfPreviousAccess,
  type NoteReadAccess,
} from "../utils/note-read-scope";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUINotesLoadControllerDeps = Pick<
  GlobalUIPartDeps,
  | "bgModules"
  | "clearAnnotationsConfirmedByOwnReferences"
  | "ensureValidContext"
  | "events"
  | "getAnnotationIdsAwaitingReadConfirmation"
  | "getPageNoteLoad"
  | "getSignal"
  | "getState"
  | "mergeContentReferencesIntoCache"
  | "services"
  | "setSharedState"
>;

/**
 * Loads the notes of a content entity and the replies of its notes into the
 * cache, also for a shared resource.
 */
export class GlobalUINotesLoadController {
  constructor(private readonly deps: GlobalUINotesLoadControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  getRootReferencesFromContentReferences(params: {
    references: ContentReferences;
    contentId: string;
  }): ContentEntityReference[] {
    return (
      params.references.referencesByContentEntityId?.[params.contentId]
        ?.contentEntityIds ??
      toContentEntityReferences(
        params.references.rootReferenceIds ??
          params.references.contentEntities.map((entity) => entity.id),
      )
    );
  }

  private filterReferencesForSharedResource(
    references: ContentEntityReference[],
    sharedResourceId: string,
  ): ContentEntityReference[] {
    return references.filter((reference) =>
      reference.sharedResourceIds?.includes(sharedResourceId),
    );
  }

  private addSharedResourceIdToReferences(
    references: ContentEntityReference[],
    sharedResourceId: string,
  ): ContentEntityReference[] {
    return references.map((reference) => ({
      ...reference,
      sharedResourceIds: [
        ...new Set([...(reference.sharedResourceIds ?? []), sharedResourceId]),
      ],
    }));
  }

  private getSharedNoteSourceWriterUserIds(
    referencesList: ContentReferences[],
    sharedResourceId: string,
  ): Set<string> | null {
    for (const references of referencesList) {
      const source = references.sharedNoteSources?.find(
        (candidate) => candidate.sharedResourceId === sharedResourceId,
      );
      if (source == null) {
        continue;
      }

      return new Set([
        source.ownerUserId,
        ...source.participants
          .filter(
            (participant) =>
              participant.role === "owner" || participant.role === "writer",
          )
          .map((participant) => participant.userId),
      ]);
    }

    return null;
  }

  private getSharedResourceRootReferences(params: {
    ownReferences: ContentReferences;
    sharedReferences: ContentReferences;
    contentId: string;
    sharedResourceId: string;
  }): ContentEntityReference[] {
    const sharedRootReferences = this.filterReferencesForSharedResource(
      this.getRootReferencesFromContentReferences({
        references: params.sharedReferences,
        contentId: params.contentId,
      }),
      params.sharedResourceId,
    );
    const writerUserIds = this.getSharedNoteSourceWriterUserIds(
      [params.ownReferences, params.sharedReferences],
      params.sharedResourceId,
    );
    if (writerUserIds == null) {
      return sharedRootReferences;
    }

    const contentEntitiesById = new Map(
      [
        ...params.ownReferences.contentEntities,
        ...params.sharedReferences.contentEntities,
      ].map((entity) => [entity.id, entity]),
    );
    const ownSharedRootReferences = this.getRootReferencesFromContentReferences(
      {
        references: params.ownReferences,
        contentId: params.contentId,
      },
    )
      .filter((reference) => {
        if (reference.sharedResourceIds?.includes(params.sharedResourceId)) {
          return true;
        }

        const entity = contentEntitiesById.get(reference.id);
        return (
          entity?.type === "annotation" &&
          entity.user_id != null &&
          writerUserIds.has(entity.user_id)
        );
      })
      .map((reference) => ({
        ...reference,
        sharedResourceIds: [
          ...new Set([
            ...(reference.sharedResourceIds ?? []),
            params.sharedResourceId,
          ]),
        ],
      }));

    return mergeContentEntityReferences(
      sharedRootReferences,
      ownSharedRootReferences,
    );
  }

  private readonly scopes = new Map<
    string,
    {
      access: NoteReadAccess;
      reads: Map<string, PendingCacheRead<ContentReferences | void>>;
    }
  >();

  loadNotesForContentId = async (
    contentId: string,
    force?: boolean,
    publicToken?: string | null,
    sharedResourceId?: string,
    publicNoteId?: string,
  ): Promise<ContentReferences | void> => {
    const targetEntity = resolveCachedContentEntityByAnyId(
      this.state,
      contentId,
    );
    const isAnnotationTarget = targetEntity?.type === "annotation";
    const resolvedPublicToken =
      publicToken === null
        ? undefined
        : (publicToken ?? this.state.publicTokenByContentEntityId[contentId]);
    const referenceCacheKey =
      sharedResourceId && !isAnnotationTarget
        ? buildSharedNotesReferenceKey({
            sharedResourceId,
            contentId,
          })
        : contentId;
    if (!this.deps.ensureValidContext() || this.signal.aborted) return;
    const { user, hasAuthSession } = this.state;
    const cachedToken = this.state.publicTokenByContentEntityId[contentId];
    const usesCachedToken =
      publicToken === undefined &&
      (cachedToken !== undefined || (!user && !hasAuthSession));
    const access: NoteReadAccess = {
      userId: user?.id,
      hasAuthSession,
      publicToken: resolvedPublicToken,
      publicNoteId,
      annotationResourceId: isAnnotationTarget ? sharedResourceId : undefined,
    };
    const key = targetEntity?.id ?? contentId;
    const previous = this.scopes.get(key);
    const replaced =
      previous !== undefined && replacesNoteAccess(previous.access, access);
    if (replaced) {
      for (const read of previous.reads.values()) read.cancel();
      this.deps.setSharedState(
        withoutNotesOfPreviousAccess({
          state: this.state,
          contentId,
          submittedIds: new Set(
            user && previous.access.userId === user.id
              ? this.deps.getAnnotationIdsAwaitingReadConfirmation()
              : [],
          ),
        }),
      );
    }
    const scope =
      previous && !replaced ? previous : { access, reads: new Map() };
    scope.access = {
      ...access,
      publicToken: resolvedPublicToken ?? scope.access.publicToken,
      publicNoteId: publicNoteId ?? scope.access.publicNoteId,
    };
    this.scopes.set(key, scope);
    const readKey = JSON.stringify([
      referenceCacheKey,
      resolvedPublicToken,
      publicNoteId,
    ]);
    const pageRead =
      !sharedResourceId &&
      !resolvedPublicToken &&
      !publicNoteId &&
      !isAnnotationTarget;
    const pending = scope.reads.get(readKey);
    if (pending) {
      // Page subscribers observe the owner's load state and handle failure there.
      if (pageRead) return;
      return pending.promise;
    }
    if (
      !force &&
      this.state.notesLoadStateByContentEntityId[referenceCacheKey] ===
        "success"
    )
      return;
    const signal = this.signal;
    const policy = pageRead
      ? this.deps.getPageNoteLoad(contentId, force)
      : undefined;
    const current = () =>
      !signal.aborted &&
      this.scopes.get(key) === scope &&
      this.state.user?.id === user?.id &&
      this.state.hasAuthSession === hasAuthSession &&
      (!usesCachedToken ||
        this.state.publicTokenByContentEntityId[contentId] === cachedToken) &&
      (!policy || policy.isCurrent());

    const getRootReferenceIds = () => {
      const keys = new Set([
        ...getReferenceCacheKeysForEntity(this.state, referenceCacheKey),
        ...getReferenceCacheKeysForEntity(this.state, contentId),
      ]);
      return [...keys].flatMap((key) =>
        getContentEntityReferenceIds(
          this.state.referencesByContentEntityId[key]?.contentEntityIds,
        ),
      );
    };
    const originalIds = new Set(getRootReferenceIds());
    const optimisticIds = [...originalIds].filter((id) => {
      const entity = this.state.contentEntities[id];
      return entity?.type === "annotation" && entity.unsaved === true;
    });
    const getLocallyCreatedAnnotationReferenceIds = () =>
      new Set([
        ...this.deps.getAnnotationIdsAwaitingReadConfirmation(),
        ...optimisticIds,
        ...getRootReferenceIds().filter(
          (id) =>
            !originalIds.has(id) &&
            this.state.contentEntities[id]?.type === "annotation",
        ),
      ]);

    this.deps.setSharedState({
      notesLoadStateByContentEntityId: {
        ...this.state.notesLoadStateByContentEntityId,
        [referenceCacheKey]: "running",
      },
    });

    const work = Effect.gen({ self: this }, function* () {
      if (isAnnotationTarget) {
        const references = yield* cacheRead(() =>
          this.deps.bgModules.pageInteractions.getReferencesForContentId({
            contentId,
            publicNoteId,
            publicToken: resolvedPublicToken,
            sharedResourceId,
            mode: "annotation-relationships",
          }),
        );
        if (!current()) return;
        this.deps.mergeContentReferencesIntoCache({
          references,
          loadStateKeys: [referenceCacheKey],
        });
        return references;
      } else if (
        resolvedPublicToken ||
        publicNoteId ||
        (sharedResourceId != null && this.state.user == null)
      ) {
        const references = yield* cacheRead(() =>
          this.deps.bgModules.pageInteractions.getReferencesForContentId({
            contentId,
            publicNoteId,
            publicToken: resolvedPublicToken,
            sharedResourceId,
            mode: "content-notes",
            includeRelationships: true,
          }),
        );
        if (!current()) return;
        const rootReferences = this.getRootReferencesFromContentReferences({
          references,
          contentId,
        });
        const scopedRootReferences = sharedResourceId
          ? this.addSharedResourceIdToReferences(
              rootReferences,
              sharedResourceId,
            )
          : rootReferences;

        this.deps.mergeContentReferencesIntoCache({
          references,
          referenceCacheKey: contentId,
          rootReferences: scopedRootReferences,
          mergeRootReferences: true,
        });

        if (sharedResourceId) {
          this.deps.mergeContentReferencesIntoCache({
            references,
            referenceCacheKey,
            rootReferences: scopedRootReferences,
            preserveRootReferenceIds: getLocallyCreatedAnnotationReferenceIds(),
            loadStateKeys: [referenceCacheKey],
          });
          return references;
        }

        this.deps.setSharedState({
          notesLoadStateByContentEntityId: {
            ...this.state.notesLoadStateByContentEntityId,
            [referenceCacheKey]: "success",
          },
        });
        return references;
      }

      const sources = yield* loadPageNoteSourcesEffect(
        {
          skipPersonal: policy?.skipPersonal ?? false,
          isCurrent: current,
          includeShared: () => policy?.includeShared() ?? true,
          onPersonalLoaded: () => policy?.onPersonalLoaded(),
          onSharedLoaded: () => policy?.onSharedLoaded(),
        },
        (noteAuthorScope) =>
          cacheRead(() =>
            this.deps.bgModules.pageInteractions.getReferencesForContentId({
              contentId,
              sharedResourceId,
              mode: "content-notes",
              noteAuthorScope,
              includeRelationships: true,
            }),
          ),
        (references) => {
          this.deps.clearAnnotationsConfirmedByOwnReferences({
            references,
            contentId,
          });
          this.deps.mergeContentReferencesIntoCache({
            references,
            referenceCacheKey: contentId,
            preserveRootReferenceIds: getLocallyCreatedAnnotationReferenceIds(),
          });
        },
        (references) =>
          this.deps.mergeContentReferencesIntoCache({
            references,
            referenceCacheKey: contentId,
            mergeRootReferences: true,
          }),
      );
      if (!current() || !sources) return;
      const { ownReferences, sharedReferences } = sources;

      if (sharedResourceId) {
        const selectedSharedRootReferences =
          this.getSharedResourceRootReferences({
            ownReferences,
            sharedReferences,
            contentId,
            sharedResourceId,
          });
        this.deps.mergeContentReferencesIntoCache({
          references: sharedReferences,
          referenceCacheKey,
          rootReferences: selectedSharedRootReferences,
          preserveRootReferenceIds: getLocallyCreatedAnnotationReferenceIds(),
          loadStateKeys: [referenceCacheKey],
        });
      }

      this.deps.setSharedState({
        notesLoadStateByContentEntityId: {
          ...this.state.notesLoadStateByContentEntityId,
          [referenceCacheKey]: "success",
        },
      });

      return combinePageNotes(ownReferences, sharedReferences);
    });
    const read = startCacheRead(work, signal);
    const promise = read.promise
      .catch((error) => {
        if (!current()) return;
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context: "Loading notes", errorClass: "yellow" },
        });
        this.deps.setSharedState({
          notesLoadStateByContentEntityId: {
            ...this.state.notesLoadStateByContentEntityId,
            [referenceCacheKey]: "error",
          },
        });
        emitErrorToContentScript({
          logger: this.deps.services.logger,
          // The host gives the Logic event emitter with a narrower type.
          events: this.deps.events as EventEmitter<ExtUIEvent>,
          message: "Error loading notes via cache: " + (error as Error).message,
        });
        throw error;
      })
      .finally(() => scope.reads.delete(readKey));
    scope.reads.set(readKey, { promise, cancel: read.cancel });
    return promise;
  };

  loadAnnotationRepliesForContentIds = async (
    annotationsOrIds: Array<string | AnnotationEntity>,
    force?: boolean,
    sourceContext?: {
      publicToken?: string;
      sharedResourceId?: string;
    },
  ): Promise<Record<string, ContentReferences> | void> => {
    const uniqueAnnotationIds = [
      ...new Set(
        annotationsOrIds.map((item) =>
          typeof item === "string" ? item : item.id,
        ),
      ),
    ]
      .map((id) => id.trim())
      .filter((id) => id.length > 0);
    if (uniqueAnnotationIds.length === 0) {
      return;
    }

    if (!this.deps.ensureValidContext()) {
      return;
    }

    const idsToLoad = uniqueAnnotationIds.filter((annotationId) => {
      const currentStatus =
        this.state.notesLoadStateByContentEntityId[annotationId];
      return (
        force || (currentStatus !== "running" && currentStatus !== "success")
      );
    });
    if (idsToLoad.length === 0) {
      return;
    }

    this.deps.setSharedState({
      notesLoadStateByContentEntityId: {
        ...this.state.notesLoadStateByContentEntityId,
        ...Object.fromEntries(
          idsToLoad.map((annotationId) => [
            annotationId,
            "running" as TaskState,
          ]),
        ),
      },
    });

    const signal = this.signal;
    try {
      const publicToken =
        sourceContext?.publicToken ??
        this.state.publicTokenByContentEntityId[idsToLoad[0]];
      const shouldUseCloudFunctionPerAnnotation =
        publicToken != null ||
        (this.state.user == null && sourceContext?.sharedResourceId != null);

      if (shouldUseCloudFunctionPerAnnotation) {
        const relationshipReferences = await Promise.all(
          idsToLoad.map((annotationId) =>
            this.deps.bgModules.pageInteractions.getReferencesForContentId({
              contentId: annotationId,
              publicToken:
                sourceContext?.publicToken ??
                this.state.publicTokenByContentEntityId[annotationId],
              sharedResourceId: sourceContext?.sharedResourceId,
              mode: "annotation-relationships",
            }),
          ),
        );

        const repliesByAnnotationId: Record<string, ContentReferences> = {};
        for (let index = 0; index < relationshipReferences.length; index += 1) {
          const annotationId = idsToLoad[index];
          const references = relationshipReferences[index];
          this.deps.mergeContentReferencesIntoCache({
            references,
            loadStateKeys: [annotationId],
          });
          repliesByAnnotationId[annotationId] = references;
        }

        return repliesByAnnotationId;
      }

      if (signal.aborted) return;
      const references =
        await this.deps.bgModules.pageInteractions.getReferencesForContentId({
          contentId: idsToLoad[0],
          contentIds: idsToLoad,
          publicToken,
          sharedResourceId: sourceContext?.sharedResourceId,
          mode: "annotation-relationships",
        });

      this.deps.mergeContentReferencesIntoCache({
        references,
        loadStateKeys: idsToLoad,
      });

      return Object.fromEntries(
        idsToLoad.map((annotationId) => [annotationId, references]),
      );
    } catch (error) {
      this.deps.setSharedState({
        notesLoadStateByContentEntityId: {
          ...this.state.notesLoadStateByContentEntityId,
          ...Object.fromEntries(
            idsToLoad.map((annotationId) => [
              annotationId,
              "error" as TaskState,
            ]),
          ),
        },
      });
      emitErrorToContentScript({
        logger: this.deps.services.logger,
        // The host gives the Logic event emitter with a narrower type.
        events: this.deps.events as EventEmitter<ExtUIEvent>,
        message:
          "Error loading annotation replies: " + (error as Error).message,
      });
      throw error;
    }
  };
}
