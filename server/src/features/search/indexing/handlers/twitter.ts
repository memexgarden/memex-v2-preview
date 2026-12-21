import { mapCanonicalFieldSelectorContentIdDeterministic } from '@app/common/features/page-interactions'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import { extractTwitterEmbedText } from '../../extractors/types/twitter'
import { runStandardIndexingHandler } from '../shared/handler-utils'
import { persistSelectorChunks } from '../shared/selector-chunks'
import type { IndexingHandler } from '../shared/types'
import {
    buildCanonicalChunkSpecsForIndexing,
    canonicalChunksToPendingEmbeddings,
} from '../shared/canonical-chunks'

const INDEXING_DONE_STATUS = 'indexing-done'
const PROFILE_INDEX_WAIT_TIMEOUT_MS = 15_000
const PROFILE_INDEX_WAIT_INTERVAL_MS = 100

function toMetadataObject(metadata: unknown): Record<string, unknown> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Record<string, unknown>
}

async function waitForIndexedTwitterProfile(params: {
    context: Parameters<IndexingHandler>[0]
    authorHandle: string
}): Promise<{ id: string; metadata: unknown } | null> {
    const deadline = Date.now() + PROFILE_INDEX_WAIT_TIMEOUT_MS

    while (Date.now() < deadline) {
        const profileRow =
            await params.context.deps.storage.search.findContentEntityByTypeAndExternalId(
                {
                    type: 'twitterProfile',
                    externalId: params.authorHandle,
                },
            )

        if (profileRow?.id) {
            const metadata = toMetadataObject(profileRow.metadata)
            if (profileRow.lifecycle_status === INDEXING_DONE_STATUS) {
                return profileRow
            }
        }

        await new Promise((resolve) =>
            setTimeout(resolve, PROFILE_INDEX_WAIT_INTERVAL_MS),
        )
    }

    return null
}

async function syncTwitterProfileTitleRelationship(
    context: Parameters<IndexingHandler>[0],
): Promise<void> {
    const authorHandle = normalizeTwitterHandle(
        typeof context.contentRow.author_handle === 'string'
            ? context.contentRow.author_handle
            : null,
    )
    if (!authorHandle) {
        return
    }

    const profileRow = await waitForIndexedTwitterProfile({
        context,
        authorHandle,
    })
    if (!profileRow?.id) {
        return
    }

    const displayName = (() => {
        const metadata = toMetadataObject(profileRow.metadata)
        return typeof metadata.author_name === 'string'
            ? metadata.author_name.trim()
            : ''
    })()
    if (!displayName) {
        return
    }

    const titleChunkContentId =
        await mapCanonicalFieldSelectorContentIdDeterministic({
            externalId: authorHandle,
            fieldKey: 'title',
        })

    await persistSelectorChunks({
        deps: context.deps,
        userId: context.effectiveUserId,
        parentContentEntityId: profileRow.id,
        parentContentType: 'twitterProfile',
        skipStaleCleanup: true,
        selectorChunks: [
            {
                selectorContentId: titleChunkContentId,
                selectorType: 'title',
                chunkRole: 'title',
                index: 0,
                fieldKey: 'title',
                text: displayName,
                externalId: authorHandle,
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

export const indexTwitterContent: IndexingHandler = async (context) => {
    const chunks = await buildCanonicalChunkSpecsForIndexing({
        deps: context.deps,
        contentEntityId: context.row.id,
        contentType: context.effectiveType,
        externalId: context.row.external_id,
        row: context.contentRow,
        userId: context.effectiveUserId,
    })
    const result = await runStandardIndexingHandler(context, {
        pendingEmbeddings: canonicalChunksToPendingEmbeddings(chunks),
        selectorChunks: chunks,
        fallbackEmbedText: extractTwitterEmbedText(context.contentRow),
        embeddingErrorLabel: 'Twitter embedding error:',
    })

    await syncTwitterProfileTitleRelationship(context)

    return result
}
