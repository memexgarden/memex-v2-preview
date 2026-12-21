import { runStandardIndexingHandler } from '../shared/handler-utils'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'
import type { IndexingHandler } from '../shared/types'

const BOOK_EMBEDDABLE_CHUNK_ROLES = new Set(['title', 'description'])

export const indexBookContent: IndexingHandler = async (context) => {
    const canonicalChunks = await buildCanonicalChunkSpecsForIndexing({
        deps: context.deps,
        contentEntityId: context.row.id,
        contentType: context.effectiveType,
        externalId: context.row.external_id,
        row: context.contentRow,
        userId: context.effectiveUserId,
    })
    const embeddableChunks = canonicalChunks.filter((chunk) =>
        BOOK_EMBEDDABLE_CHUNK_ROLES.has(chunk.chunkRole),
    )

    return runStandardIndexingHandler(context, {
        pendingEmbeddings: canonicalChunksToPendingEmbeddings(embeddableChunks),
        selectorChunks: canonicalChunks,
        asyncEmbeddingsFunctionName: 'process-content-embeddings',
        embeddingErrorLabel: 'Book embedding error:',
    })
}
