import { extractSubstackPublicationEmbedText } from '../../extractors/types/substack-publication'
import { runStandardIndexingHandler } from '../shared/handler-utils'
import type { IndexingHandler } from '../shared/types'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'

export const indexSubstackPublicationContent: IndexingHandler = async (
    context,
) => {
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
        fallbackEmbedText: extractSubstackPublicationEmbedText(
            context.contentRow,
        ),
        embeddingErrorLabel: 'Substack publication embedding error:',
    })
}
