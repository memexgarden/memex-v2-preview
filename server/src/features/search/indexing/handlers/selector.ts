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

    // A stop between the chunk and its point would leave them different.
    const manualSearchChunk = yield* Effect.gen(function* () {
      const { deps, row } = context;
      if (row.user_id == null) return null;
      if (searchableContent == null) {
        yield* deleteManualSelectorSearchChunks({ deps, selectorId: row.id });
        return null;
      }
      return yield* persistManualSelectorSearchChunk({
        deps,
        selectorId: row.id,
        contentRow: context.contentRow,
        selectorType: searchableContent.selectorType,
        text: searchableContent.text,
      });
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
