import type { BackendDatabaseClient } from '../../../types/database'
import type { QdrantPayload } from './qdrant-search-storage'

export interface QdrantSyncClaim {
    content_id: string
    claim_id: string
    revision: number
}

export interface QdrantBackfillProgress {
    enqueued: number
    cursor: string | null
    done: boolean
    revision: number
}

export type QdrantSyncMode = 'full' | 'payload_only'

export interface QdrantSyncSource {
    contentId: string
    revision: number
    syncMode: QdrantSyncMode
    userIds: string[]
    hasMore: boolean
    chunks: Array<{
        id: string
        text: string
        dense: number[] | null
        payload: QdrantPayload
    }>
}

type DynamicDatabaseRpc = (
    functionName: string,
    args: Record<string, unknown>,
) => PromiseLike<{
    data: unknown
    error: { message: string } | null
}>

function record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Invalid Qdrant synchronization source')
    }
    return value as Record<string, unknown>
}

function parseUserIds(value: unknown): string[] {
    if (
        !Array.isArray(value) ||
        !value.every((entry) => typeof entry === 'string')
    ) {
        throw new Error('Malformed Qdrant synchronization user_ids')
    }
    return [...new Set(value)].sort()
}

export class QdrantSearchSyncStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async bindTarget(target: string): Promise<void> {
        const { error } = await this.db.rpc('bind_qdrant_search_sync_target', {
            p_target: target,
        })
        if (error) throw error
    }

    async claim(limit: number): Promise<QdrantSyncClaim[]> {
        const { data, error } = await this.db.rpc('claim_qdrant_search_sync', {
            p_limit: limit,
        })
        if (error) throw error
        return data ?? []
    }

    async getSource(
        claimId: string,
        cursor?: string,
        limit = 64,
    ): Promise<QdrantSyncSource | null> {
        const { data, error } = await this.db.rpc(
            'get_qdrant_search_sync_source_v2',
            { p_claim_id: claimId, p_after: cursor, p_limit: limit },
        )
        if (error) throw error
        if (data === null) return null
        const source = record(data)
        if (
            typeof source.content_id !== 'string' ||
            typeof source.revision !== 'number' ||
            (source.sync_mode !== 'full' &&
                source.sync_mode !== 'payload_only') ||
            !Array.isArray(source.chunks)
        ) {
            throw new Error('Malformed Qdrant synchronization source')
        }
        const userIds = parseUserIds(source.user_ids)
        return {
            contentId: source.content_id,
            revision: source.revision,
            syncMode: source.sync_mode,
            userIds,
            hasMore: source.chunks.length > limit,
            chunks: source.chunks.slice(0, limit).map((value) => {
                const chunk = record(value)
                if (
                    typeof chunk.id !== 'string' ||
                    typeof chunk.text !== 'string'
                ) {
                    throw new Error('Malformed Qdrant synchronization chunk')
                }
                const payload = record(chunk.payload)
                if (
                    typeof payload.content_id !== 'string' ||
                    typeof payload.revision !== 'number' ||
                    typeof payload.chunk_type !== 'string'
                ) {
                    throw new Error(
                        'Qdrant synchronization payload is missing content_id, revision or chunk_type',
                    )
                }
                const chunkUserIds =
                    payload.user_ids === undefined
                        ? userIds
                        : parseUserIds(payload.user_ids)
                const dense: unknown =
                    chunk.dense === null
                        ? null
                        : JSON.parse(String(chunk.dense))
                if (
                    dense !== null &&
                    (!Array.isArray(dense) ||
                        dense.length !== 1536 ||
                        !dense.every(
                            (n) => typeof n === 'number' && Number.isFinite(n),
                        ))
                ) {
                    throw new Error('Invalid canonical chunk embedding')
                }
                return {
                    id: chunk.id,
                    text: chunk.text,
                    dense: dense as number[] | null,
                    payload: {
                        content_id: payload.content_id,
                        revision: payload.revision,
                        chunk_type: payload.chunk_type,
                        user_ids: chunkUserIds,
                    },
                }
            }),
        }
    }

    async beginWrite(claimId: string): Promise<boolean> {
        const { data, error } = await this.db.rpc(
            'begin_qdrant_search_sync_write',
            { p_claim_id: claimId },
        )
        if (error) throw error
        return data === true
    }

    async finish(
        claimId: string,
        success: boolean,
        errorMessage?: string,
    ): Promise<void> {
        const { error } = await this.db.rpc('finish_qdrant_search_sync', {
            p_claim_id: claimId,
            p_success: success,
            p_error: errorMessage,
        })
        if (error) throw error
    }

    async configureScope(input: {
        userId?: string
        fullCorpus?: boolean
    }): Promise<void> {
        const { error } = await this.db.rpc(
            'configure_qdrant_search_sync_scope',
            {
                p_user_id: input.userId,
                p_full_corpus: input.fullCorpus ?? false,
            },
        )
        if (error) throw error
    }

    async requestBackfill(): Promise<void> {
        const { error } = await this.db.rpc('request_qdrant_search_backfill')
        if (error) throw error
    }

    async advanceBackfill(limit: number): Promise<QdrantBackfillProgress> {
        const { data, error } = await this.db.rpc(
            'advance_qdrant_search_backfill',
            { p_limit: limit },
        )
        if (error) throw error
        const progress = record(data)
        if (
            typeof progress.enqueued !== 'number' ||
            !Number.isSafeInteger(progress.enqueued) ||
            (progress.cursor !== null && typeof progress.cursor !== 'string') ||
            typeof progress.done !== 'boolean' ||
            typeof progress.revision !== 'number'
        ) {
            throw new Error('Invalid Qdrant backfill progress response')
        }
        return {
            enqueued: progress.enqueued,
            cursor: progress.cursor,
            done: progress.done,
            revision: progress.revision,
        }
    }

    async status(): Promise<Record<string, unknown>> {
        const { data, error } = await this.db.rpc('qdrant_search_sync_status')
        if (error) throw error
        return record(data)
    }

    async coverage(): Promise<Record<string, unknown>> {
        const { data, error } = await this.db.rpc('qdrant_search_sync_coverage')
        if (error) throw error
        return record(data)
    }

    async recover(claimId: string, writersStopped: boolean): Promise<boolean> {
        const { data, error } = await this.db.rpc(
            'recover_qdrant_search_sync',
            {
                p_claim_id: claimId,
                p_writers_stopped: writersStopped,
            },
        )
        if (error) throw error
        return data === true
    }

    async rebindTarget(input: {
        expectedTarget: string
        newTarget: string
        writersStopped: boolean
    }): Promise<void> {
        const db = this.db as typeof this.db & {
            rpc: DynamicDatabaseRpc
        }
        const { error } = await db.rpc('rebind_qdrant_search_sync_target', {
            p_expected_target: input.expectedTarget,
            p_new_target: input.newTarget,
            p_writers_stopped: input.writersStopped,
        })
        if (error) throw error
    }

    async requeueSince(since: string): Promise<number> {
        const db = this.db as typeof this.db & {
            rpc: DynamicDatabaseRpc
        }
        const { data, error } = await db.rpc(
            'requeue_qdrant_search_sync_since',
            { p_since: since },
        )
        if (error) throw error
        if (typeof data !== 'number' || !Number.isSafeInteger(data)) {
            throw new Error('Invalid Qdrant requeue count')
        }
        return data
    }
}
