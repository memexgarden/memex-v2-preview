import { embeddingCheckpoints } from "../shared/embedding-checkpoints";
import { chunkArray } from "@app/common/features/core/utils/chunk-array";
import { Effect } from "effect";
import { attempt, attemptWrite } from "../../../core/utils/attempt";
import { buildCanonicalChunks } from "../shared/handler-utils";
import {
  buildEmbeddingGenerationIssue,
  insertPendingEmbeddings,
  prepareSearchChunks,
} from "../shared/embeddings";
import type { IndexingContext, IndexingHandler } from "../shared/types";
import { canonicalChunksToPendingEmbeddings } from "../shared/canonical-chunks";
import { persistSelectorChunks } from "../shared/selector-chunks";
import { DEFAULT_IN_FILTER_BATCH_SIZE } from "../shared/in-filter";
import { EMBED_DEBOUNCE_SECONDS } from "../shared/target";

function isManualSelectorChunk(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return false;
  }
  return (metadata as Record<string, unknown>).chunk_role === "manual_selector";
}

export const indexChatThreadContent: IndexingHandler = (context) =>
  Effect.gen(function* () {
    let embeddingUpdated = false;
    const durableMessages = yield* attempt(() =>
      context.deps.storage.search.getChatThreadMessages(context.row.id),
    );
    const usesDurableMessages =
      context.contentRow.message_schema_version === 2 ||
      durableMessages.length > 0;
    const contentRow = usesDurableMessages
      ? {
          ...context.contentRow,
          messages: durableMessages,
        }
      : context.contentRow;

    const desiredChunks = yield* buildCanonicalChunks(context, contentRow);

    const existingCanonicalChunks = (yield* attempt(() =>
      context.deps.storage.search.getSearchChunks({
        contentEntityId: context.row.id,
      }),
    )).filter((chunk) => !isManualSelectorChunk(chunk.metadata));

    const existingById = new Map(
      existingCanonicalChunks.map((chunk) => [chunk.id, chunk]),
    );
    const desiredIds = new Set(
      desiredChunks.flatMap((chunk) =>
        chunk.searchChunkId ? [chunk.searchChunkId] : [],
      ),
    );

    const staleChunkIds = existingCanonicalChunks
      .filter((chunk) => !desiredIds.has(chunk.id))
      .map((chunk) => chunk.id);

    const keptChunks = existingCanonicalChunks.filter((chunk) =>
      desiredIds.has(chunk.id),
    );
    let nextMessageOrdinal =
      keptChunks.reduce(
        (maxOrdinal, chunk) =>
          chunk.chunk_type === "text_chunk"
            ? Math.max(maxOrdinal, chunk.ordinal)
            : maxOrdinal,
        -1,
      ) + 1;

    const chunksToUpsert = desiredChunks
      .filter((chunk) => {
        if (!chunk.searchChunkId) {
          return true;
        }
        const existing = existingById.get(chunk.searchChunkId);
        if (!existing) {
          return true;
        }
        return chunk.selectorType === "title" && existing.text !== chunk.text;
      })
      .map((chunk) => {
        if (chunk.selectorType === "title") {
          return { ...chunk, index: 0 };
        }
        return { ...chunk, index: nextMessageOrdinal++ };
      });

    if (staleChunkIds.length > 0) {
      // A stop waits for both stores, so search never finds a removed passage.
      const { search, searchQdrant } = context.deps.storage;
      yield* Effect.gen(function* () {
        yield* attempt(() =>
          search.cleanupStaleContentIndexRows({
            parentContentEntityId: context.row.id,
            keepSearchChunkIds: [...desiredIds],
            keepSelectorContentIds: desiredChunks.map(
              (chunk) => chunk.selectorContentId,
            ),
            pruneStaleSelectorRows: !context.preserveStaleSelectorRowsRequested,
          }),
        );
        if (searchQdrant) {
          yield* searchQdrant.deletePoints(staleChunkIds);
        }
      }).pipe(Effect.uninterruptible);
    }

    const effectiveEmbeddingUserId =
      context.processingUserId ??
      context.deps.userId ??
      context.effectiveUserId;
    const shouldEmbed =
      !context.skipEmbeddingsRequested && context.supportsEmbeddings;
    const shouldDeferEmbedding = shouldEmbed && context.skipEmbedding;
    const shouldEmbedInline = shouldEmbed && !context.skipEmbedding;

    const persistedChunks =
      chunksToUpsert.length > 0
        ? (yield* persistSelectorChunks({
            deps: context.deps,
            userId: effectiveEmbeddingUserId,
            parentContentEntityId: context.row.id,
            parentContentType: context.effectiveType,
            preserveStaleSelectorRows:
              context.preserveStaleSelectorRowsRequested,
            skipStaleCleanup: true,
            selectorChunks: chunksToUpsert,
            ...(shouldDeferEmbedding ? { queueEmbeddingJobs: {} } : {}),
          })).chunks
        : [];

    const upsertedChunkIds = persistedChunks.flatMap((item) =>
      item.searchChunkId ? [item.searchChunkId] : [],
    );
    const embeddingErrors: unknown[] = [];
    // A kept passage has no embedding when an earlier attempt failed.
    const keptIdsWithoutEmbedding = new Set(
      keptChunks
        .filter((chunk) => chunk.model_version === null)
        .map((chunk) => chunk.id),
    );
    for (const id of upsertedChunkIds) keptIdsWithoutEmbedding.delete(id);
    const chunksToEmbed = [
      ...persistedChunks,
      ...canonicalChunksToPendingEmbeddings(
        desiredChunks.filter(
          ({ searchChunkId }) =>
            searchChunkId && keptIdsWithoutEmbedding.has(searchChunkId),
        ),
      ),
    ];

    if (shouldDeferEmbedding && upsertedChunkIds.length > 0) {
      const nextRetryAt = new Date(
        Date.now() + EMBED_DEBOUNCE_SECONDS * 1000,
      ).toISOString();
      yield* Effect.forEach(
        chunkArray(upsertedChunkIds, DEFAULT_IN_FILTER_BATCH_SIZE),
        (searchChunkIds) =>
          attemptWrite(() =>
            context.deps.storage.search.deferPendingSearchChunkEmbeddings({
              contentEntityId: context.row.id,
              searchChunkIds,
              nextRetryAt,
            }),
          ),
        { discard: true },
      );
      if (context.deps.storage.searchQdrant) {
        yield* prepareSearchChunks({
          deps: context.deps,
          entityId: context.row.id,
          searchChunkIds: upsertedChunkIds,
        });
      }
    } else if (shouldEmbedInline && chunksToEmbed.length > 0) {
      embeddingUpdated = yield* insertPendingEmbeddings({
        deps: context.deps,
        userId: effectiveEmbeddingUserId,
        entityId: context.row.id,
        items: chunksToEmbed,
        checkpoints: yield* embeddingCheckpoints(
          context,
          effectiveEmbeddingUserId,
          chunksToEmbed,
        ),
        errorLabel: "Chat thread embedding error:",
        onEmbeddingError: (error) => embeddingErrors.push(error),
      });
    } else if (
      context.deps.storage.searchQdrant &&
      upsertedChunkIds.length > 0
    ) {
      yield* prepareSearchChunks({
        deps: context.deps,
        entityId: context.row.id,
        searchChunkIds: upsertedChunkIds,
      });
    }

    if (!context.skipEmbeddingsRequested && !context.supportsEmbeddings) {
      context.deps.services.logger.warn(
        "Skipping embeddings because OpenRouter embeddings are unavailable",
        { entityId: context.row.id },
      );
    }

    return {
      ftsUpdated: false,
      embeddingUpdated,
      embeddingIssue: buildEmbeddingGenerationIssue({
        errors: embeddingErrors,
        itemCount: chunksToEmbed.length,
        embeddingUpdated,
      }),
    };
  });
