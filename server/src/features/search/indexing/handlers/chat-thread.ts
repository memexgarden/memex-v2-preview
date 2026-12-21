import {
    buildEmbeddingGenerationIssue,
    insertPendingEmbeddings,
} from '../shared/embeddings'
import type { IndexingHandler } from '../shared/types'
import { buildCanonicalChunkSpecsForIndexing } from '../shared/canonical-chunks'
import { persistSelectorChunks } from '../shared/selector-chunks'
import { EMBED_DEBOUNCE_SECONDS } from '../shared/target'

function isManualSelectorChunk(metadata: unknown): boolean {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return false
    }
    return (
        (metadata as Record<string, unknown>).chunk_role === 'manual_selector'
    )
}

export const indexChatThreadContent: IndexingHandler = async (context) => {
    let embeddingUpdated = false
    const durableMessages =
        await context.deps.storage.search.getChatThreadMessages(context.row.id)
    const usesDurableMessages =
        context.contentRow.message_schema_version === 2 ||
        durableMessages.length > 0
    const contentRow = usesDurableMessages
        ? {
              ...context.contentRow,
              messages: durableMessages,
          }
        : context.contentRow

    const desiredChunks = await buildCanonicalChunkSpecsForIndexing({
        deps: context.deps,
        contentEntityId: context.row.id,
        contentType: context.effectiveType,
        externalId: context.row.external_id,
        row: contentRow,
        userId: context.effectiveUserId,
    })

    const existingCanonicalChunks = (
        await context.deps.storage.search.getSearchChunks({
            contentEntityId: context.row.id,
        })
    ).filter((chunk) => !isManualSelectorChunk(chunk.metadata))

    const existingById = new Map(
        existingCanonicalChunks.map((chunk) => [chunk.id, chunk]),
    )
    const desiredIds = new Set(
        desiredChunks.flatMap((chunk) =>
            chunk.searchChunkId ? [chunk.searchChunkId] : [],
        ),
    )

    const staleChunkIds = existingCanonicalChunks
        .filter((chunk) => !desiredIds.has(chunk.id))
        .map((chunk) => chunk.id)

    const keptChunks = existingCanonicalChunks.filter((chunk) =>
        desiredIds.has(chunk.id),
    )
    let nextMessageOrdinal =
        keptChunks.reduce(
            (maxOrdinal, chunk) =>
                chunk.chunk_type === 'text_chunk'
                    ? Math.max(maxOrdinal, chunk.ordinal)
                    : maxOrdinal,
            -1,
        ) + 1

    const chunksToUpsert = desiredChunks
        .filter((chunk) => {
            if (!chunk.searchChunkId) {
                return true
            }
            const existing = existingById.get(chunk.searchChunkId)
            if (!existing) {
                return true
            }
            return (
                chunk.selectorType === 'title' && existing.text !== chunk.text
            )
        })
        .map((chunk) => {
            if (chunk.selectorType === 'title') {
                return { ...chunk, index: 0 }
            }
            return { ...chunk, index: nextMessageOrdinal++ }
        })

    if (staleChunkIds.length > 0) {
        await context.deps.storage.search.cleanupStaleContentIndexRows({
            parentContentEntityId: context.row.id,
            keepSearchChunkIds: [...desiredIds],
            keepSelectorContentIds: desiredChunks.map(
                (chunk) => chunk.selectorContentId,
            ),
            pruneStaleSelectorRows: !context.preserveStaleSelectorRowsRequested,
        })
        if (context.deps.storage.searchQdrant) {
            await context.deps.storage.searchQdrant.deletePoints(staleChunkIds)
        }
    }

    const effectiveEmbeddingUserId =
        context.processingUserId ??
        context.deps.userId ??
        context.effectiveUserId
    const shouldEmbed =
        !context.skipEmbeddingsRequested && context.supportsEmbeddings
    const shouldDeferEmbedding = shouldEmbed && context.skipEmbedding
    const shouldEmbedInline = shouldEmbed && !context.skipEmbedding

    const persistedChunks =
        chunksToUpsert.length > 0
            ? (
                  await persistSelectorChunks({
                      deps: context.deps,
                      userId: effectiveEmbeddingUserId,
                      parentContentEntityId: context.row.id,
                      parentContentType: context.effectiveType,
                      preserveStaleSelectorRows:
                          context.preserveStaleSelectorRowsRequested,
                      skipStaleCleanup: true,
                      selectorChunks: chunksToUpsert,
                      ...(shouldDeferEmbedding
                          ? { queueEmbeddingJobs: {} }
                          : {}),
                  })
              ).chunks
            : []

    const upsertedChunkIds = persistedChunks.flatMap((item) =>
        item.searchChunkId ? [item.searchChunkId] : [],
    )
    const embeddingErrors: unknown[] = []

    if (shouldDeferEmbedding && upsertedChunkIds.length > 0) {
        await context.deps.storage.search.deferPendingSearchChunkEmbeddings({
            contentEntityId: context.row.id,
            searchChunkIds: upsertedChunkIds,
            nextRetryAt: new Date(
                Date.now() + EMBED_DEBOUNCE_SECONDS * 1000,
            ).toISOString(),
        })
        if (context.deps.storage.searchQdrant) {
            await context.deps.searchWorkflow.prepareSearchContentChunks({
                entityId: context.row.id,
                chunks: await context.deps.storage.search.getSearchChunks({
                    contentEntityId: context.row.id,
                    searchChunkIds: upsertedChunkIds,
                }),
            })
        }
    } else if (shouldEmbedInline && persistedChunks.length > 0) {
        embeddingUpdated = await insertPendingEmbeddings({
            deps: context.deps,
            userId: effectiveEmbeddingUserId,
            entityId: context.row.id,
            items: persistedChunks,
            errorLabel: 'Chat thread embedding error:',
            onEmbeddingError: (error) => embeddingErrors.push(error),
        })
    } else if (
        context.deps.storage.searchQdrant &&
        upsertedChunkIds.length > 0
    ) {
        await context.deps.searchWorkflow.prepareSearchContentChunks({
            entityId: context.row.id,
            chunks: await context.deps.storage.search.getSearchChunks({
                contentEntityId: context.row.id,
                searchChunkIds: upsertedChunkIds,
            }),
        })
    }

    if (!context.skipEmbeddingsRequested && !context.supportsEmbeddings) {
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
            itemCount: persistedChunks.length,
            embeddingUpdated,
        }),
    }
}
