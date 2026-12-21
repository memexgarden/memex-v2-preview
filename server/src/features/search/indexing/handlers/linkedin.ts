import { mapCanonicalFieldSelectorContentIdDeterministic } from '@app/common/features/page-interactions'
import { extractLinkedInEmbedText } from '../../extractors/types/linkedin'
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

async function waitForIndexedLinkedInProfile(params: {
    context: Parameters<IndexingHandler>[0]
    profileExternalId: string
}): Promise<{ id: string; metadata: unknown } | null> {
    const deadline = Date.now() + PROFILE_INDEX_WAIT_TIMEOUT_MS

    while (Date.now() < deadline) {
        const profileRow =
            await params.context.deps.storage.search.findContentEntityByTypeAndExternalId(
                {
                    type: 'linkedinProfile',
                    externalId: params.profileExternalId,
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

async function syncLinkedInProfileTitleRelationship(
    context: Parameters<IndexingHandler>[0],
): Promise<void> {
    const profileExternalId =
        typeof context.contentRow.author_url === 'string'
            ? context.contentRow.author_url.trim().toLowerCase()
            : typeof context.contentRow.author_id === 'string'
              ? context.contentRow.author_id.trim().toLowerCase()
              : typeof context.contentRow.author_handle === 'string'
                ? context.contentRow.author_handle.trim().toLowerCase()
                : ''
    if (!profileExternalId) {
        return
    }

    const profileRow = await waitForIndexedLinkedInProfile({
        context,
        profileExternalId,
    })
    if (!profileRow?.id) {
        return
    }

    const displayName = (() => {
        const metadata = toMetadataObject(profileRow.metadata)
        return typeof metadata.author_name === 'string'
            ? metadata.author_name.trim()
            : typeof metadata.title === 'string'
              ? metadata.title.trim()
              : ''
    })()
    if (!displayName) {
        return
    }

    const titleChunkContentId =
        await mapCanonicalFieldSelectorContentIdDeterministic({
            externalId: profileExternalId,
            fieldKey: 'title',
        })

    await persistSelectorChunks({
        deps: context.deps,
        userId: context.effectiveUserId,
        parentContentEntityId: profileRow.id,
        parentContentType: 'linkedinProfile',
        skipStaleCleanup: true,
        selectorChunks: [
            {
                selectorContentId: titleChunkContentId,
                selectorType: 'title',
                chunkRole: 'title',
                index: 0,
                fieldKey: 'title',
                text: displayName,
                externalId: profileExternalId,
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

export const indexLinkedInContent: IndexingHandler = async (context) => {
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
        fallbackEmbedText: extractLinkedInEmbedText(context.contentRow),
        embeddingErrorLabel: 'LinkedIn embedding error:',
    })

    await syncLinkedInProfileTitleRelationship(context)

    return result
}
