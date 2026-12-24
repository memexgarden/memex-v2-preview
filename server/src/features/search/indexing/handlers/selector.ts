import { Effect } from "effect";
import { attempt } from "../../../core/utils/attempt";
import {
  buildEmbeddingGenerationIssue,
  insertPendingEmbeddings,
} from "../shared/embeddings";
import { resolveSearchableSelectorContent } from "../shared/selector-searchable-content";
import {
  deleteManualSelectorSearchChunks,
  persistManualSelectorSearchChunk,
} from "../shared/selector-chunks";
import type { IndexingHandler } from "../shared/types";

export const indexSelectorContent: IndexingHandler = (context) =>
  Effect.gen(function* () {
    const searchableContent = yield* attempt(() =>
      resolveSearchableSelectorContent({
        deps: context.deps,
        selectorId: context.row.id,
        userId: context.effectiveUserId,
        contentRow: context.contentRow,
      }),
    );

    // The old chunk is removed before the new one is stored, in both stores.
    const manualSearchChunk = yield* Effect.gen(function* () {
      const { deps, row } = context;
      if (row.user_id == null) return null;
      if (searchableContent == null) {
        yield* attempt(() =>
          deleteManualSelectorSearchChunks({ deps, selectorId: row.id }),
        );
        return null;
      }
      const chunk = yield* attempt(() =>
        persistManualSelectorSearchChunk({
          deps,
          selectorId: row.id,
          contentRow: context.contentRow,
          selectorType: searchableContent.selectorType,
          text: searchableContent.text,
        }),
      );
      if (chunk != null) {
        // Write the selector chunk's Qdrant point in this call, also when
        // embeddings are off; embeddings below only add the dense vector.
        const chunks = yield* attempt(() =>
          deps.storage.search.getSearchChunks({
            contentEntityId: chunk.parentContentEntityId,
            searchChunkIds: [chunk.searchChunkId],
          }),
        );
        yield* attempt(() =>
          deps.searchWorkflow.prepareSearchContentChunks({
            entityId: chunk.parentContentEntityId,
            chunks,
          }),
        );
      }
      return chunk;
    }).pipe(Effect.uninterruptible);

    let embeddingUpdated = false;
    const embeddingErrors: unknown[] = [];

    if (
      !context.skipEmbedding &&
      !context.skipEmbeddingsRequested &&
      context.supportsEmbeddings
    ) {
      embeddingUpdated =
        searchableContent == null || manualSearchChunk == null
          ? false
          : yield* insertPendingEmbeddings({
              deps: context.deps,
              userId:
                context.processingUserId ??
                context.deps.userId ??
                context.effectiveUserId,
              entityId: manualSearchChunk.parentContentEntityId,
              items: [
                {
                  type: searchableContent.embeddingType,
                  text: searchableContent.text,
                  sourceContentEntityId: context.row.id,
                  searchChunkId: manualSearchChunk.searchChunkId,
                },
              ],
              errorLabel: "Selector embedding error:",
              skipPrepare: true,
              onEmbeddingError: (error) => embeddingErrors.push(error),
            });
    } else if (
      searchableContent != null &&
      !context.skipEmbedding &&
      !context.skipEmbeddingsRequested &&
      !context.supportsEmbeddings
    ) {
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
        itemCount:
          searchableContent != null && manualSearchChunk != null ? 1 : 0,
        embeddingUpdated,
      }),
      message:
        manualSearchChunk != null || embeddingUpdated
          ? undefined
          : "No-op: selector content has no searchable text",
    };
  });
