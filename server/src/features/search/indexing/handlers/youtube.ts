import { mapCanonicalFieldSelectorContentIdDeterministic } from '@app/common/features/page-interactions'
import { runStandardIndexingHandler } from '../shared/handler-utils'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'
import { persistSelectorChunks } from '../shared/selector-chunks'
import type { IndexingHandler } from '../shared/types'

const YOUTUBE_EMBEDDING_BATCH_SIZE = 12
const YOUTUBE_EMBEDDING_BATCH_CONCURRENCY = 3
const INDEXING_DONE_STATUS = 'indexing-done'
const CHANNEL_INDEX_WAIT_TIMEOUT_MS = 15_000
const CHANNEL_INDEX_WAIT_INTERVAL_MS = 100

function toMetadataObject(metadata: unknown): Record<string, unknown> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Record<string, unknown>
}

async function waitForIndexedYoutubeChannel(params: {
    context: Parameters<IndexingHandler>[0]
    channelId: string
}): Promise<{ id: string; metadata: unknown } | null> {
    const deadline = Date.now() + CHANNEL_INDEX_WAIT_TIMEOUT_MS

    while (Date.now() < deadline) {
        const channelRow =
            await params.context.deps.storage.search.findContentEntityByTypeAndExternalId(
                {
                    type: 'youtubeChannel',
                    externalId: params.channelId,
                },
            )

        if (channelRow?.id) {
            const metadata = toMetadataObject(channelRow.metadata)
            if (channelRow.lifecycle_status === INDEXING_DONE_STATUS) {
                return channelRow
            }
        }

        await new Promise((resolve) =>
            setTimeout(resolve, CHANNEL_INDEX_WAIT_INTERVAL_MS),
        )
    }

    return null
}

async function syncYoutubeChannelTitleRelationship(
    context: Parameters<IndexingHandler>[0],
): Promise<void> {
    const channelId =
        typeof context.contentRow.channel_id === 'string'
            ? context.contentRow.channel_id.trim()
            : ''
    if (!channelId) {
        return
    }

    const channelRow = await waitForIndexedYoutubeChannel({
        context,
        channelId,
    })
    if (!channelRow?.id) {
        return
    }

    const channelTitle = (() => {
        const metadata = toMetadataObject(channelRow.metadata)
        return typeof metadata.title === 'string' ? metadata.title.trim() : ''
    })()
    if (!channelTitle) {
        return
    }

    const titleChunkContentId =
        await mapCanonicalFieldSelectorContentIdDeterministic({
            externalId: channelId,
            fieldKey: 'title',
        })

    await persistSelectorChunks({
        deps: context.deps,
        userId: context.effectiveUserId,
        parentContentEntityId: channelRow.id,
        parentContentType: 'youtubeChannel',
        skipStaleCleanup: true,
        selectorChunks: [
            {
                selectorContentId: titleChunkContentId,
                selectorType: 'title',
                chunkRole: 'title',
                index: 0,
                fieldKey: 'title',
                text: channelTitle,
                externalId: channelId,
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

export const indexYoutubeContent: IndexingHandler = async (context) => {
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
        asyncEmbeddingsFunctionName: 'process-content-embeddings',
        asyncEmbeddingsBatchSize: YOUTUBE_EMBEDDING_BATCH_SIZE,
        embeddingErrorLabel: 'YouTube batched embedding error:',
        batchSize: YOUTUBE_EMBEDDING_BATCH_SIZE,
        concurrency: YOUTUBE_EMBEDDING_BATCH_CONCURRENCY,
    })

    await syncYoutubeChannelTitleRelationship(context)

    return result
}
