import type { BackendDatabaseClient } from '../../../types/database'
import type { QdrantNamedEntityAliasRecord } from './qdrant-named-entities-storage'

const MAX_IN_FILTER_VALUES = 100

export interface NamedEntityAliasSyncQueueItem {
    aliasId: string
    revision: number
}

export interface NamedEntityAliasBackfillState {
    backfillCursor: string | null
    backfillCompletedAt: string | null
}

type AliasWithEntityKindRow = {
    id: string
    named_entity_id: string
    alias: string
    normalized_alias: string
    extraction_certainty: string
    is_primary: boolean
    named_entities: { kind: string } | Array<{ kind: string }> | null
}

function chunkValues<T>(values: T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let index = 0; index < values.length; index += size) {
        chunks.push(values.slice(index, index + size))
    }
    return chunks
}

function mapAliasWithKindRow(
    row: AliasWithEntityKindRow,
): QdrantNamedEntityAliasRecord {
    const entityRel = row.named_entities
    const kind = Array.isArray(entityRel) ? entityRel[0]?.kind : entityRel?.kind
    return {
        id: row.id,
        namedEntityId: row.named_entity_id,
        alias: row.alias,
        normalizedAlias: row.normalized_alias,
        kind: kind ?? 'other',
        extractionCertainty: row.extraction_certainty,
        isPrimary: row.is_primary,
    }
}

export class QdrantNamedEntitiesSyncStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async listQueueBatch(
        limit: number,
    ): Promise<NamedEntityAliasSyncQueueItem[]> {
        const { data, error } = await this.db
            .from('qdrant_named_entity_alias_sync_queue')
            .select('alias_id, revision')
            .order('updated_at', { ascending: true })
            .order('alias_id', { ascending: true })
            .limit(limit)
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => ({
            aliasId: row.alias_id,
            revision: Number(row.revision),
        }))
    }

    async ackQueueBatch(
        items: NamedEntityAliasSyncQueueItem[],
    ): Promise<number> {
        if (items.length === 0) {
            return 0
        }
        const { data, error } = await this.db.rpc(
            'ack_qdrant_named_entity_alias_sync',
            {
                p_items: items.map((item) => ({
                    alias_id: item.aliasId,
                    revision: item.revision,
                })),
            },
        )
        if (error) {
            throw error
        }
        return typeof data === 'number' ? data : 0
    }

    async countQueue(): Promise<number> {
        const { count, error } = await this.db
            .from('qdrant_named_entity_alias_sync_queue')
            .select('alias_id', { count: 'exact', head: true })
        if (error) {
            throw error
        }
        return count ?? 0
    }

    async getAliasesByIds(
        aliasIds: string[],
    ): Promise<QdrantNamedEntityAliasRecord[]> {
        const uniqueIds = [...new Set(aliasIds.filter(Boolean))]
        const records: QdrantNamedEntityAliasRecord[] = []
        for (const chunk of chunkValues(uniqueIds, MAX_IN_FILTER_VALUES)) {
            const { data, error } = await this.db
                .from('named_entity_aliases')
                .select(
                    'id, named_entity_id, alias, normalized_alias, extraction_certainty, is_primary, named_entities(kind)',
                )
                .in('id', chunk)
            if (error) {
                throw error
            }
            for (const row of (data ??
                []) as unknown as AliasWithEntityKindRow[]) {
                records.push(mapAliasWithKindRow(row))
            }
        }
        return records
    }

    async getExistingAliasIds(aliasIds: string[]): Promise<Set<string>> {
        const uniqueIds = [...new Set(aliasIds.filter(Boolean))]
        const existing = new Set<string>()
        for (const chunk of chunkValues(uniqueIds, MAX_IN_FILTER_VALUES)) {
            const { data, error } = await this.db
                .from('named_entity_aliases')
                .select('id')
                .in('id', chunk)
            if (error) {
                throw error
            }
            for (const row of data ?? []) {
                if (row.id) {
                    existing.add(row.id)
                }
            }
        }
        return existing
    }

    async getAliasesByNamedEntityIds(
        namedEntityIds: string[],
    ): Promise<QdrantNamedEntityAliasRecord[]> {
        const uniqueIds = [...new Set(namedEntityIds.filter(Boolean))]
        const records: QdrantNamedEntityAliasRecord[] = []
        for (const chunk of chunkValues(uniqueIds, MAX_IN_FILTER_VALUES)) {
            const { data, error } = await this.db
                .from('named_entity_aliases')
                .select(
                    'id, named_entity_id, alias, normalized_alias, extraction_certainty, is_primary, named_entities(kind)',
                )
                .in('named_entity_id', chunk)
                .order('id', { ascending: true })
            if (error) {
                throw error
            }
            for (const row of (data ??
                []) as unknown as AliasWithEntityKindRow[]) {
                records.push(mapAliasWithKindRow(row))
            }
        }
        return records
    }

    async listAliasesPage(params: {
        afterId: string | null
        limit: number
    }): Promise<QdrantNamedEntityAliasRecord[]> {
        let query = this.db
            .from('named_entity_aliases')
            .select(
                'id, named_entity_id, alias, normalized_alias, extraction_certainty, is_primary, named_entities(kind)',
            )
            .order('id', { ascending: true })
            .limit(params.limit)
        if (params.afterId) {
            query = query.gt('id', params.afterId)
        }
        const { data, error } = await query
        if (error) {
            throw error
        }
        return ((data ?? []) as unknown as AliasWithEntityKindRow[]).map(
            mapAliasWithKindRow,
        )
    }

    async countAllAliases(): Promise<number> {
        const { count, error } = await this.db
            .from('named_entity_aliases')
            .select('id', { count: 'exact', head: true })
        if (error) {
            throw error
        }
        return count ?? 0
    }

    async getBackfillState(): Promise<NamedEntityAliasBackfillState> {
        const { data, error } = await this.db
            .from('qdrant_named_entity_alias_sync_state')
            .select('backfill_cursor, backfill_completed_at')
            .eq('id', true)
            .maybeSingle()
        if (error) {
            throw error
        }
        return {
            backfillCursor: data?.backfill_cursor ?? null,
            backfillCompletedAt: data?.backfill_completed_at ?? null,
        }
    }

    async saveBackfillState(params: {
        backfillCursor: string | null
        backfillCompletedAt?: string | null
    }): Promise<void> {
        const updatePayload: {
            backfill_cursor: string | null
            backfill_completed_at?: string | null
            updated_at: string
        } = {
            backfill_cursor: params.backfillCursor,
            updated_at: new Date().toISOString(),
        }
        if (params.backfillCompletedAt !== undefined) {
            updatePayload.backfill_completed_at = params.backfillCompletedAt
        }
        const { error } = await this.db
            .from('qdrant_named_entity_alias_sync_state')
            .upsert({
                id: true,
                ...updatePayload,
            })
        if (error) {
            throw error
        }
    }
}

export type QdrantNamedEntitiesSyncStorageInterface = Pick<
    QdrantNamedEntitiesSyncStorage,
    keyof QdrantNamedEntitiesSyncStorage
>
