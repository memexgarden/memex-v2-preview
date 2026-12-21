import { runStandardIndexingHandler } from '../shared/handler-utils'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'
import type { IndexingHandler } from '../shared/types'

export const indexWebContent: IndexingHandler = async (context) => {
    const canonicalChunks = await buildCanonicalChunkSpecsForIndexing({
        deps: context.deps,
        contentEntityId: context.row.id,
        contentType: context.effectiveType,
        externalId: context.row.external_id,
        row: context.contentRow,
        userId: context.effectiveUserId,
    })

    return runStandardIndexingHandler(context, {
        pendingEmbeddings: canonicalChunksToPendingEmbeddings(canonicalChunks),
        selectorChunks: canonicalChunks,
        asyncEmbeddingsFunctionName: 'process-content-embeddings',
        embeddingErrorLabel: 'Web HTML embedding error:',
    })
}
