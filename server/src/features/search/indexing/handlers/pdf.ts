import { runStandardIndexingHandler } from '../shared/handler-utils'
import type { IndexingHandler } from '../shared/types'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'

export const indexPdfContent: IndexingHandler = async (context) => {
    const pages = await context.deps.storage.search.getPdfDocumentPages(
        context.row.id,
    )
    const title =
        typeof context.contentRow.title === 'string'
            ? context.contentRow.title
            : ''
    const authors = Array.isArray(context.contentRow.authors)
        ? context.contentRow.authors
              .filter((item): item is string => typeof item === 'string')
              .join('\n')
        : ''
    const abstract =
        typeof context.contentRow.abstract === 'string'
            ? context.contentRow.abstract
            : ''
    const canonicalChunks = await buildCanonicalChunkSpecsForIndexing({
        deps: context.deps,
        contentEntityId: context.row.id,
        contentType: context.effectiveType,
        externalId: context.row.external_id,
        row: {
            ...context.contentRow,
            pages: (pages ?? []).map((page) => ({
                pageNumber: page.page_number,
                text: page.text ?? '',
            })),
        },
        userId: context.effectiveUserId,
    })

    return runStandardIndexingHandler(context, {
        pendingEmbeddings: canonicalChunksToPendingEmbeddings(canonicalChunks),
        selectorChunks: canonicalChunks,
        fallbackEmbedText: [title, authors, abstract]
            .filter(Boolean)
            .join('\n'),
        embeddingErrorLabel: 'PDF embedding error:',
        asyncEmbeddingsFunctionName: 'process-pdf-embeddings',
    })
}
