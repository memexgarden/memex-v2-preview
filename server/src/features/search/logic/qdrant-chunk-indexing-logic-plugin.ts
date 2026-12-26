import { Effect, Result } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { chunkArray } from "@app/common/features/core/utils/chunk-array";
import type { BackendLogicProps } from "../../core/logic/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import type { QdrantSearchStorageInterface } from "../storage/types";
import type { QdrantChunkInput } from "./types";

type QdrantChunkIndexingDeps = BackendLogicProps<"searchQdrant" | "search">;

const QDRANT_SYNC_POINTS_BATCH_SIZE = 64;
const QDRANT_USER_DELETION_SYNC_CONCURRENCY = 8;

/**
 * Writes lexical points and payload user_ids to Qdrant before dense embeddings.
 * A stop starts no later chunks, but a change of the users finishes. The
 * content is marked as indexed at the end, so the synchronization queue repeats
 * what a stop or a failure left out.
 */
export class QdrantChunkIndexingLogicPlugin extends Logic<
  QdrantChunkIndexingDeps,
  Record<string, never>
> {
  constructor(deps: QdrantChunkIndexingDeps) {
    super({ deps, initialState: {} });
  }

  prepare(params: {
    entityId: string;
    chunks: QdrantChunkInput[];
  }): Effect.Effect<number | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const qdrant = yield* this.requireQdrant();
      const chunks = params.chunks.filter((chunk) => chunk.text.trim());
      if (chunks.length === 0) return null;

      const { revision, userIds } = yield* this.readSyncState(params.entityId);
      yield* this.syncChunkBatches(qdrant, {
        entityId: params.entityId,
        chunks,
        revision,
        userIds,
      });
      return revision;
    });
  }

  syncEntity(params: {
    entityId: string;
    chunks: QdrantChunkInput[];
    deleteStaleWhenEmpty?: boolean;
  }): Effect.Effect<number | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const qdrant = yield* this.requireQdrant();
      const chunks = params.chunks.filter((chunk) => chunk.text.trim());
      if (chunks.length === 0 && !params.deleteStaleWhenEmpty) {
        return null;
      }

      const { revision, userIds } = yield* this.readSyncState(params.entityId);
      yield* this.syncChunkBatches(qdrant, {
        entityId: params.entityId,
        chunks,
        revision,
        userIds,
      });
      yield* qdrant.deleteContentPoints(
        params.entityId,
        chunks.map((chunk) => chunk.id),
        revision,
      );
      yield* this.markIndexed(params.entityId, revision);
      return revision;
    });
  }

  /**
   * Writes the content's current library users to its existing Qdrant
   * points. Library writes bump the content's sync revision, so the update
   * is fenced against older point writes the same way indexing is.
   */
  syncSearchContentUserIds({
    contentId,
  }: {
    contentId: string;
  }): Effect.Effect<void, unknown> {
    const { search } = this.deps.storage;
    return Effect.gen({ self: this }, function* () {
      const qdrant = yield* this.requireQdrant();
      const revision = yield* attempt(() =>
        search.findQdrantContentRevision(contentId),
      );
      // No sync row means the content has never had search chunks, so it
      // has no Qdrant points to update.
      if (revision == null) return;
      const userIds = yield* attempt(() =>
        search.getQdrantContentUserIds(contentId),
      );
      yield* qdrant.setPayloadByContentId(
        contentId,
        { user_ids: userIds, revision },
        { maxRevision: revision },
      );
      yield* this.markIndexed(contentId, revision);
    }).pipe(Effect.uninterruptible);
  }

  deleteSearchContentPoints({
    contentId,
  }: {
    contentId: string;
  }): Effect.Effect<void, unknown> {
    const { search } = this.deps.storage;
    return Effect.gen({ self: this }, function* () {
      const qdrant = yield* this.requireQdrant();
      const revision = yield* attempt(() =>
        search.findQdrantContentRevision(contentId),
      );
      if (revision == null) return;
      yield* qdrant.deleteContentPoints(contentId, [], revision);
      yield* this.markIndexed(contentId, revision);
    }).pipe(Effect.uninterruptible);
  }

  collectUserSearchIndexTargets(params: {
    userId: string;
  }): Effect.Effect<
    { ownedContentIds: string[]; libraryContentIds: string[] },
    unknown
  > {
    return attempt(() =>
      this.deps.storage.search.listUserSearchIndexTargets(params.userId),
    ).pipe(
      Effect.map(({ ownedContentIds, libraryContentIds }) => {
        const ownedIds = new Set(ownedContentIds);
        return {
          ownedContentIds,
          libraryContentIds: libraryContentIds.filter(
            (id) => !ownedIds.has(id),
          ),
        };
      }),
    );
  }

  /** Updates all content, and then fails with the first error. */
  syncDeletedUserSearchIndex(params: {
    ownedContentIds: string[];
    libraryContentIds: string[];
  }): Effect.Effect<void, unknown> {
    if (!this.deps.storage.searchQdrant) return Effect.void;
    const updates = [
      ...params.ownedContentIds.map((contentId) =>
        this.deleteSearchContentPoints({ contentId }),
      ),
      ...params.libraryContentIds.map((contentId) =>
        this.syncSearchContentUserIds({ contentId }),
      ),
    ];
    return Effect.forEach(updates, Effect.result, {
      concurrency: QDRANT_USER_DELETION_SYNC_CONCURRENCY,
    }).pipe(
      Effect.flatMap((results) => {
        const failed = results.find(Result.isFailure);
        return failed ? Effect.fail(failed.failure) : Effect.void;
      }),
    );
  }

  private requireQdrant(): Effect.Effect<QdrantSearchStorageInterface, Error> {
    const { searchQdrant } = this.deps.storage;
    return searchQdrant
      ? Effect.succeed(searchQdrant)
      : Effect.fail(new Error("Qdrant is required for chunk indexing"));
  }

  /**
   * Reuse the existing sync revision to fence older sync writes/cleanup
   * and populate user_ids so newly indexed points are immediately searchable.
   */
  private readSyncState(
    entityId: string,
  ): Effect.Effect<{ revision: number; userIds: string[] }, unknown> {
    const { search } = this.deps.storage;
    return Effect.all(
      {
        revision: attempt(() => search.getQdrantContentRevision(entityId)),
        userIds: attempt(() => search.getQdrantContentUserIds(entityId)),
      },
      { concurrency: "unbounded" },
    );
  }

  private markIndexed(
    contentId: string,
    revision: number,
  ): Effect.Effect<void, unknown> {
    return attemptWrite(() =>
      this.deps.storage.search.markQdrantSearchContentIndexed({
        contentId,
        revision,
      }),
    );
  }

  private syncChunkBatches(
    qdrant: QdrantSearchStorageInterface,
    params: {
      entityId: string;
      chunks: QdrantChunkInput[];
      revision: number;
      userIds: string[];
    },
  ): Effect.Effect<void, unknown> {
    return Effect.forEach(
      chunkArray(params.chunks, QDRANT_SYNC_POINTS_BATCH_SIZE),
      (batch) =>
        qdrant.syncPoints(
          batch.map((chunk) => ({
            id: chunk.id,
            text: chunk.text,
            payload: {
              content_id: params.entityId,
              chunk_type: chunk.chunk_type,
              revision: params.revision,
              user_ids: params.userIds,
            },
          })),
        ),
      { discard: true },
    );
  }
}
