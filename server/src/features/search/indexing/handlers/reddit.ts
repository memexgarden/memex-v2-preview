import { mapCanonicalFieldSelectorContentIdDeterministic } from '@app/common/features/page-interactions'
import { extractRedditEmbedText } from '../../extractors/types/reddit'
import { runStandardIndexingHandler } from '../shared/handler-utils'
import { persistSelectorChunks } from '../shared/selector-chunks'
import type { IndexingHandler } from '../shared/types'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'

function toMetadataObject(metadata: unknown): Record<string, unknown> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Record<string, unknown>
}

async function syncSubredditTitleRelationship(
    context: Parameters<IndexingHandler>[0],
): Promise<void> {
    const subredditName =
        typeof context.contentRow.subreddit_name === 'string'
            ? context.contentRow.subreddit_name.trim()
            : ''
    if (!subredditName) {
        return
    }

    const subredditExternalId = `subreddit:${subredditName.toLowerCase()}`

    const subredditRow =
        await context.deps.storage.search.findContentEntityByTypeAndExternalId({
            type: 'subreddit',
            externalId: subredditExternalId,
        })
    if (!subredditRow?.id) {
        return
    }

    const subredditTitle = (() => {
        const metadata = toMetadataObject(subredditRow.metadata)
        return typeof metadata.title === 'string' ? metadata.title.trim() : ''
    })()
    if (!subredditTitle) {
        return
    }

    const titleChunkContentId =
        await mapCanonicalFieldSelectorContentIdDeterministic({
            externalId: subredditExternalId,
            fieldKey: 'title',
        })

    await persistSelectorChunks({
        deps: context.deps,
        userId: context.effectiveUserId,
        parentContentEntityId: subredditRow.id,
        parentContentType: 'subreddit',
        skipStaleCleanup: true,
        selectorChunks: [
            {
                selectorContentId: titleChunkContentId,
                selectorType: 'title',
                chunkRole: 'title',
                index: 0,
                fieldKey: 'title',
                text: subredditTitle,
                externalId: subredditExternalId,
            },
        ],
    })

    await context.deps.storage.pageInteractions.upsertContentEntityRelationship(
        {
            sourceContentId: titleChunkContentId,
            targetContentId: context.row.id,
        },
    )
}

export const indexRedditContent: IndexingHandler = async (context) => {
    const canonicalChunks = await buildCanonicalChunkSpecsForIndexing({
        deps: context.deps,
        contentEntityId: context.row.id,
        contentType: context.effectiveType,
        externalId: context.row.external_id,
        row: context.contentRow,
        userId: context.effectiveUserId,
    })

    const result = await runStandardIndexingHandler(context, {
        pendingEmbeddings: canonicalChunksToPendingEmbeddings(canonicalChunks),
        selectorChunks: canonicalChunks,
        fallbackEmbedText: extractRedditEmbedText(context.contentRow),
        embeddingErrorLabel: 'Reddit embedding error:',
    })

    await syncSubredditTitleRelationship(context)

    return result
}
