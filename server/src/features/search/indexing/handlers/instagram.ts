import { extractInstagramEmbedText } from '../../extractors/types/instagram'
import { runStandardIndexingHandler } from '../shared/handler-utils'
import type { IndexingHandler } from '../shared/types'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'
import { keepEmbeddedChunkRoles } from '../shared/embedded-chunk-roles'

export const indexInstagramContent: IndexingHandler = async (context) => {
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
        fallbackEmbedText: extractInstagramEmbedText(context.contentRow),
        embeddingErrorLabel: 'Instagram embedding error:',
    })
}

export const indexInstagramProfileContent: IndexingHandler = async (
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
        pendingEmbeddings: keepEmbeddedChunkRoles(
            'instagramProfile',
            canonicalChunksToPendingEmbeddings(canonicalChunks),
        ),
        selectorChunks: canonicalChunks,
        embeddingErrorLabel: 'Instagram profile embedding error:',
    })
}
