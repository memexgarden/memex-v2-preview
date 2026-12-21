import { runStandardIndexingHandler } from '../shared/handler-utils'
import type { IndexingHandler } from '../shared/types'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'
import { keepEmbeddedChunkRoles } from '../shared/embedded-chunk-roles'

export const indexLinkedInCompanyContent: IndexingHandler = async (context) => {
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
            'linkedinCompany',
            canonicalChunksToPendingEmbeddings(canonicalChunks),
        ),
        selectorChunks: canonicalChunks,
        embeddingErrorLabel: 'LinkedIn company embedding error:',
    })
}
