import {
    buildEmbeddingGenerationIssue,
    insertPendingEmbeddings,
} from '../shared/embeddings'
import { resolveSearchableSelectorContent } from '../shared/selector-searchable-content'
import {
    deleteManualSelectorSearchChunks,
    persistManualSelectorSearchChunk,
} from '../shared/selector-chunks'
import type { IndexingHandler } from '../shared/types'

export const indexSelectorContent: IndexingHandler = async (context) => {
    const searchableContent = await resolveSearchableSelectorContent({
        deps: context.deps,
        selectorId: context.row.id,
        userId: context.effectiveUserId,
        contentRow: context.contentRow,
    })

    const manualSearchChunk =
        searchableContent != null && context.row.user_id != null
            ? await persistManualSelectorSearchChunk({
                  deps: context.deps,
                  selectorId: context.row.id,
                  contentRow: context.contentRow,
                  selectorType: searchableContent.selectorType,
                  text: searchableContent.text,
              })
            : null

    if (searchableContent == null && context.row.user_id != null) {
        await deleteManualSelectorSearchChunks({
            deps: context.deps,
            selectorId: context.row.id,
        })
    }

    if (manualSearchChunk != null) {
        // Write the selector chunk's Qdrant point in this call, also when
        // embeddings are off; embeddings below only add the dense vector.
        await context.deps.searchWorkflow.prepareSearchContentChunks({
            entityId: manualSearchChunk.parentContentEntityId,
            chunks: await context.deps.storage.search.getSearchChunks({
                contentEntityId: manualSearchChunk.parentContentEntityId,
                searchChunkIds: [manualSearchChunk.searchChunkId],
            }),
        })
    }

    let embeddingUpdated = false
    const embeddingErrors: unknown[] = []

    if (
        !context.skipEmbedding &&
        !context.skipEmbeddingsRequested &&
        context.supportsEmbeddings
    ) {
        embeddingUpdated =
            searchableContent == null || manualSearchChunk == null
                ? false
                : await insertPendingEmbeddings({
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
                      errorLabel: 'Selector embedding error:',
                      skipPrepare: true,
                      onEmbeddingError: (error) => embeddingErrors.push(error),
                  })
    } else if (
        searchableContent != null &&
        !context.skipEmbedding &&
        !context.skipEmbeddingsRequested &&
        !context.supportsEmbeddings
    ) {
        context.deps.services.logger.warn(
            'Skipping embeddings because OpenRouter embeddings are unavailable',
            { entityId: context.row.id },
        )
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
                : 'No-op: selector content has no searchable text',
    }
}
