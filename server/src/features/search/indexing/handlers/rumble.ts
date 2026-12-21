import { mapCanonicalFieldSelectorContentIdDeterministic } from '@app/common/features/page-interactions'
import { getRumbleChannelExternalIdFromUrl } from '@app/common/utils/url-utils/rumble-url'
import {
    extractRumbleChannelEmbedText,
    extractRumbleEmbedText,
} from '../../extractors/types/rumble'
import { runStandardIndexingHandler } from '../shared/handler-utils'
import { persistSelectorChunks } from '../shared/selector-chunks'
import type { IndexingHandler } from '../shared/types'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'

const INDEXING_DONE_STATUS = 'indexing-done'
const CHANNEL_INDEX_WAIT_TIMEOUT_MS = 15_000
const CHANNEL_INDEX_WAIT_INTERVAL_MS = 100

async function waitForIndexedRumbleChannel(params: {
    context: Parameters<IndexingHandler>[0]
    channelExternalId: string
}): Promise<{ id: string; metadata: unknown } | null> {
    const deadline = Date.now() + CHANNEL_INDEX_WAIT_TIMEOUT_MS

    while (Date.now() < deadline) {
        const channelRow =
            await params.context.deps.storage.search.findContentEntityByTypeAndExternalId(
                {
                    type: 'rumbleChannel',
                    externalId: params.channelExternalId,
                },
            )
        if (channelRow?.lifecycle_status === INDEXING_DONE_STATUS) {
            return channelRow
        }

        await new Promise((resolve) =>
            setTimeout(resolve, CHANNEL_INDEX_WAIT_INTERVAL_MS),
        )
    }

    return null
}

// Links the channel's title chunk to the video, as YouTube and X do for their
// authors, so channel matches surface the channel's videos.
async function syncRumbleChannelTitleRelationship(
    context: Parameters<IndexingHandler>[0],
): Promise<void> {
    const authorUrl =
        typeof context.contentRow.author_url === 'string'
            ? context.contentRow.author_url
            : undefined
    const channelExternalId = getRumbleChannelExternalIdFromUrl(authorUrl)
    if (!channelExternalId) {
        return
    }

    const channelRow = await waitForIndexedRumbleChannel({
        context,
        channelExternalId,
    })
    const channelMetadata =
        channelRow?.metadata &&
        typeof channelRow.metadata === 'object' &&
        !Array.isArray(channelRow.metadata)
            ? (channelRow.metadata as Record<string, unknown>)
            : {}
    const channelTitle =
        typeof channelMetadata.title === 'string'
            ? channelMetadata.title.trim()
            : ''
    if (!channelRow?.id || !channelTitle) {
        return
    }

    const titleChunkContentId =
        await mapCanonicalFieldSelectorContentIdDeterministic({
            externalId: channelExternalId,
            fieldKey: 'title',
        })

    await persistSelectorChunks({
        deps: context.deps,
        userId: context.effectiveUserId,
        parentContentEntityId: channelRow.id,
        parentContentType: 'rumbleChannel',
        skipStaleCleanup: true,
        selectorChunks: [
            {
                selectorContentId: titleChunkContentId,
                selectorType: 'title',
                chunkRole: 'title',
                index: 0,
                fieldKey: 'title',
                text: channelTitle,
                externalId: channelExternalId,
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

export const indexRumbleContent: IndexingHandler = async (context) => {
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
        fallbackEmbedText: extractRumbleEmbedText(context.contentRow),
        embeddingErrorLabel: 'Rumble embedding error:',
    })

    await syncRumbleChannelTitleRelationship(context)

    return result
}

export const indexRumbleChannelContent: IndexingHandler = async (context) => {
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
        fallbackEmbedText: extractRumbleChannelEmbedText(context.contentRow),
        embeddingErrorLabel: 'Rumble channel embedding error:',
    })
}
