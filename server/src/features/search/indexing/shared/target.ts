import type { FunctionHandlerDeps } from '../../../../functions/types'
import type { ContentEntityRow } from '../../../../utils/content-entity'
import { fetchWithInFilter } from './in-filter'
import type { IndexContentPayload, NormalizedIndexRequest } from './types'

export const EMBED_DEBOUNCE_SECONDS = 30

function hasRecentEmbedding(updatedAt: string | null | undefined): boolean {
    if (!updatedAt) {
        return false
    }

    const lastUpdated = new Date(updatedAt).getTime()
    return Date.now() - lastUpdated < EMBED_DEBOUNCE_SECONDS * 1000
}

export function normalizeIndexContentPayload(
    payload: IndexContentPayload,
): NormalizedIndexRequest {
    const directEntityId =
        ('content_entity_id' in payload && payload.content_entity_id) ||
        ('entity_id' in payload && payload.entity_id) ||
        undefined

    if (directEntityId) {
        return {
            entityId: directEntityId,
            type: payload.type,
            force: Boolean(payload.force),
            payloadUserId: payload.user_id,
            processingRequestId:
                'processing_request_id' in payload
                    ? payload.processing_request_id
                    : undefined,
            preserveStaleSelectorRowsRequested:
                ('preserve_stale_selector_rows' in payload &&
                    Boolean(payload.preserve_stale_selector_rows)) ||
                false,
            skipEmbeddingsRequested:
                ('skip_embeddings' in payload &&
                    Boolean(payload.skip_embeddings)) ||
                ('skipEmbeddings' in payload &&
                    Boolean(payload.skipEmbeddings)),
        }
    }

    if (
        'table' in payload &&
        payload.table === 'user_content_entities' &&
        payload.type === 'INSERT' &&
        payload.record
    ) {
        return {
            entityId: payload.record.content_id,
            force: false,
            payloadUserId: payload.record.user_id,
            preserveStaleSelectorRowsRequested: false,
            skipEmbeddingsRequested: false,
        }
    }

    return {
        force: false,
        preserveStaleSelectorRowsRequested: false,
        skipEmbeddingsRequested: false,
    }
}

export async function fetchIndexingRow(
    deps: FunctionHandlerDeps,
    entityId: string,
): Promise<ContentEntityRow | null> {
    let row: ContentEntityRow | null | undefined
    let fetchError: unknown

    const maxAttempts = 3
    for (let i = 0; i < maxAttempts; i += 1) {
        try {
            row = await deps.storage.search.getIndexingContentEntity(entityId)
            fetchError = undefined
        } catch (error) {
            fetchError = error
        }
        if (row || fetchError || i === maxAttempts - 1) {
            break
        }

        await new Promise((resolve) => setTimeout(resolve, 1000 * (i + 1)))
    }

    if (fetchError) {
        throw fetchError
    }

    return row ?? null
}

export async function resolveEffectiveUserId(params: {
    deps: FunctionHandlerDeps
    row: ContentEntityRow
    payloadUserId?: string
}): Promise<string | null> {
    const candidate =
        params.row.user_id ?? params.payloadUserId ?? params.deps.userId ?? null
    if (!candidate) {
        return null
    }
    // Shared content (row.user_id == null) may be indexed asynchronously after
    // the triggering user's account/profile was deleted. Drop a missing profile
    // id so chunk persistence and billing do not fail on user_profiles FKs.
    if (!params.row.user_id) {
        const exists =
            await params.deps.storage.search.hasUserProfile(candidate)
        if (!exists) {
            return null
        }
    }
    return candidate
}

export async function shouldDebounceEmbeddings(params: {
    deps: FunctionHandlerDeps
    entityId: string
    force: boolean
}): Promise<boolean> {
    return shouldDebounceEmbeddingsForEntityIds({
        deps: params.deps,
        entityIds: [params.entityId],
        force: params.force,
    })
}

export async function shouldDebounceEmbeddingsForEntityIds(params: {
    deps: FunctionHandlerDeps
    entityIds: string[]
    force: boolean
}): Promise<boolean> {
    if (params.force) {
        return false
    }

    const entityIds = [...new Set(params.entityIds)].filter(Boolean)
    if (entityIds.length === 0) {
        return false
    }

    const existingRows = await fetchWithInFilter({
        ids: entityIds,
        fetchByIds: async (batchIds) => {
            const chunkRows =
                await params.deps.storage.search.getRecentSearchChunkEmbeddingRows(
                    batchIds,
                )

            return (
                (chunkRows ?? []) as Array<{
                    content_entity_id: string
                    embedding_updated_at: string | null
                }>
            ).map((row) => ({
                entity_id: row.content_entity_id,
                updated_at: row.embedding_updated_at,
            })) as Array<{
                entity_id: string
                updated_at: string | null
            }>
        },
    })

    const latestUpdatedAtByEntityId = new Map<string, string>()
    for (const row of existingRows ?? []) {
        if (typeof row.entity_id !== 'string' || !row.updated_at) {
            continue
        }

        const existingUpdatedAt = latestUpdatedAtByEntityId.get(row.entity_id)
        if (
            !existingUpdatedAt ||
            new Date(row.updated_at).getTime() >
                new Date(existingUpdatedAt).getTime()
        ) {
            latestUpdatedAtByEntityId.set(row.entity_id, row.updated_at)
        }
    }

    return entityIds.every((entityId) =>
        hasRecentEmbedding(latestUpdatedAtByEntityId.get(entityId)),
    )
}
