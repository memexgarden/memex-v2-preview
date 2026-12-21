import type { Database } from '@app/common/storage/database.types'
import type {
    NamedEntityExtractionCertainty,
    NamedEntityKind,
} from '@app/common/features/named-entities/types'
import type { BackendDatabaseClient } from '../../../types/database'

type NamedEntityAliasInsert =
    Database['public']['Tables']['named_entity_aliases']['Insert']
type NamedEntitySkippedMentionInsert =
    Database['public']['Tables']['named_entity_skipped_mentions']['Insert']
type ContentEntityNamedEntityInsert =
    Database['public']['Tables']['content_entity_named_entities']['Insert']
type ContentSearchChunkNamedEntityInsert =
    Database['public']['Tables']['content_search_chunk_named_entities']['Insert']

const MAX_IN_FILTER_VALUES = 100
const USER_ENTITY_PAGE_SIZE = 1000
const VALID_KINDS = new Set<NamedEntityKind>([
    'person',
    'organization',
    'location',
    'product',
    'event',
    'work',
    'other',
])

export type NamedEntityFilterOptionRow = {
    id: string
    name: string
    normalized_name: string
    kind: string
    description: string | null
    association_count: number
}

export type NamedEntityCandidateRecord = {
    id: string
    canonicalName: string
    kind: NamedEntityKind
    description?: string
    disambiguationHint?: string
}

export type NamedEntitySkippedMentionRecord = {
    contentEntityId: string
    searchChunkId: string | null
    selectorContentEntityId: string | null
    mentionText: string
    normalizedMention: string
    kind: NamedEntityKind
    skipReason: string
    candidateNamedEntityIds: string[]
    resolverRationale: string | null
    extractionCertainty: NamedEntityExtractionCertainty
    indexingGenerationId: string | null
}

export type ContentEntityNamedEntityRecord = {
    contentEntityId: string
    namedEntityId: string
    extractionCertainty: NamedEntityExtractionCertainty
    evidenceCount: number
}

export type NamedEntityEvidenceRecord = {
    contentEntityId: string
    searchChunkId: string
    selectorContentEntityId: string | null
    namedEntityId: string
    mentionText: string
    normalizedMention: string
    extractionCertainty: NamedEntityExtractionCertainty
}

function chunkValues<T>(values: T[], chunkSize: number): T[][] {
    const chunks: T[][] = []
    for (let index = 0; index < values.length; index += chunkSize) {
        chunks.push(values.slice(index, index + chunkSize))
    }
    return chunks
}

function mapCandidateRow(row: {
    id: string
    canonical_name: string
    kind: string
    description: string | null
    disambiguation_hint: string | null
}): NamedEntityCandidateRecord | null {
    if (!VALID_KINDS.has(row.kind as NamedEntityKind)) {
        return null
    }
    return {
        id: row.id,
        canonicalName: row.canonical_name,
        kind: row.kind as NamedEntityKind,
        description: row.description ?? undefined,
        disambiguationHint: row.disambiguation_hint ?? undefined,
    }
}

export class NamedEntitiesStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async getUserNamedEntityIds(userId: string): Promise<string[]> {
        const ids: string[] = []
        let from = 0
        while (true) {
            const { data, error } = await this.db
                .from('user_named_entities')
                .select('named_entity_id')
                .eq('user_id', userId)
                .gt('saved_content_count', 0)
                .order('named_entity_id', { ascending: true })
                .range(from, from + USER_ENTITY_PAGE_SIZE - 1)
            if (error) {
                throw error
            }
            const rows = data ?? []
            for (const row of rows) {
                if (row.named_entity_id) {
                    ids.push(row.named_entity_id)
                }
            }
            if (rows.length < USER_ENTITY_PAGE_SIZE) {
                break
            }
            from += USER_ENTITY_PAGE_SIZE
        }
        return ids
    }

    async getFilterOptions(params: {
        userId: string
        limit: number
        namedEntityIds?: string[] | null
        cursor?: {
            associationCount: number
            namedEntityId: string
        } | null
    }): Promise<NamedEntityFilterOptionRow[]> {
        const rpcArgs: Record<string, unknown> = {
            p_user_id: params.userId,
            p_query: '',
            p_limit: params.limit,
            p_cursor_association_count: params.cursor?.associationCount ?? null,
            p_cursor_named_entity_id: params.cursor?.namedEntityId ?? null,
            p_named_entity_ids: params.namedEntityIds ?? null,
        }
        const { data, error } = await (
            this.db as unknown as {
                rpc: (
                    fn: string,
                    args: Record<string, unknown>,
                ) => Promise<{
                    data: NamedEntityFilterOptionRow[] | null
                    error: unknown
                }>
            }
        ).rpc('search_named_entity_filter_options', rpcArgs)
        if (error) {
            throw error
        }
        return data ?? []
    }

    async findCandidatesByAliases(
        normalizedAliases: string[],
    ): Promise<Map<string, NamedEntityCandidateRecord[]>> {
        const candidatesByAlias = new Map<
            string,
            NamedEntityCandidateRecord[]
        >()
        if (normalizedAliases.length === 0) {
            return candidatesByAlias
        }

        const aliasRows: Array<{
            normalized_alias: string
            named_entity_id: string
        }> = []
        for (const aliases of chunkValues(
            normalizedAliases,
            MAX_IN_FILTER_VALUES,
        )) {
            const { data, error } = await this.db
                .from('named_entity_aliases')
                .select('normalized_alias, named_entity_id')
                .in('normalized_alias', aliases)
            if (error) {
                throw error
            }
            aliasRows.push(...(data ?? []))
        }

        const entityIds = [
            ...new Set(aliasRows.map((row) => row.named_entity_id)),
        ]
        const candidatesById = new Map<string, NamedEntityCandidateRecord>()
        for (const ids of chunkValues(entityIds, MAX_IN_FILTER_VALUES)) {
            const { data, error } = await this.db
                .from('named_entities')
                .select(
                    'id, canonical_name, kind, description, disambiguation_hint',
                )
                .in('id', ids)
            if (error) {
                throw error
            }
            for (const row of data ?? []) {
                const candidate = mapCandidateRow(row)
                if (candidate) {
                    candidatesById.set(candidate.id, candidate)
                }
            }
        }

        for (const row of aliasRows) {
            const candidate = candidatesById.get(row.named_entity_id)
            if (!candidate) {
                continue
            }
            const candidates = candidatesByAlias.get(row.normalized_alias) ?? []
            if (!candidates.some((existing) => existing.id === candidate.id)) {
                candidates.push(candidate)
                candidatesByAlias.set(row.normalized_alias, candidates)
            }
        }
        return candidatesByAlias
    }

    async findOrCreateByPrimaryAlias(params: {
        canonicalName: string
        kind: NamedEntityKind
        normalizedPrimaryAlias: string
        extractionCertainty: NamedEntityExtractionCertainty
    }): Promise<NamedEntityCandidateRecord[]> {
        const { data, error } = await this.db.rpc(
            'find_or_create_named_entity_by_primary_alias',
            {
                p_canonical_name: params.canonicalName,
                p_kind: params.kind,
                p_normalized_primary_alias: params.normalizedPrimaryAlias,
                p_extraction_certainty: params.extractionCertainty,
            },
        )
        if (error) {
            throw error
        }
        return (data ?? []).flatMap((row) => {
            const candidate = mapCandidateRow(row)
            return candidate ? [candidate] : []
        })
    }

    async findPrimaryAliasRecords(params: {
        candidates: NamedEntityCandidateRecord[]
        normalizedPrimaryAlias: string
        kind: NamedEntityKind
    }) {
        const kindById = new Map(
            params.candidates.map((candidate) => [
                candidate.id,
                candidate.kind,
            ]),
        )
        const { data, error } = await this.db
            .from('named_entity_aliases')
            .select(
                'id, named_entity_id, alias, normalized_alias, extraction_certainty, is_primary',
            )
            .in(
                'named_entity_id',
                params.candidates.map((candidate) => candidate.id),
            )
            .eq('normalized_alias', params.normalizedPrimaryAlias)
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => ({
            id: row.id,
            namedEntityId: row.named_entity_id,
            alias: row.alias,
            normalizedAlias: row.normalized_alias,
            kind: kindById.get(row.named_entity_id) ?? params.kind,
            extractionCertainty: row.extraction_certainty,
            isPrimary: row.is_primary,
        }))
    }

    async upsertAlias(params: {
        namedEntityId: string
        alias: string
        normalizedAlias: string
        extractionCertainty: NamedEntityExtractionCertainty
        isPrimary: boolean
    }) {
        const row: NamedEntityAliasInsert = {
            named_entity_id: params.namedEntityId,
            alias: params.alias,
            normalized_alias: params.normalizedAlias,
            extraction_certainty: params.extractionCertainty,
            is_primary: params.isPrimary,
        }
        const { data, error } = await this.db
            .from('named_entity_aliases')
            .upsert(row, { onConflict: 'named_entity_id,normalized_alias' })
            .select(
                'id, named_entity_id, alias, normalized_alias, extraction_certainty, is_primary, named_entities(kind)',
            )
            .maybeSingle()
        if (error) {
            throw error
        }
        if (!data) {
            return null
        }
        const entityRel: { kind?: string } | Array<{ kind?: string }> | null =
            data.named_entities
        const kind = Array.isArray(entityRel)
            ? entityRel[0]?.kind
            : entityRel?.kind
        return {
            id: data.id,
            namedEntityId: data.named_entity_id,
            alias: data.alias,
            normalizedAlias: data.normalized_alias,
            kind: kind ?? 'other',
            extractionCertainty: data.extraction_certainty,
            isPrimary: data.is_primary,
        }
    }

    async clearSkippedMentions(contentEntityId: string): Promise<void> {
        const { error } = await this.db
            .from('named_entity_skipped_mentions')
            .delete()
            .eq('content_entity_id', contentEntityId)
        if (error) {
            throw error
        }
    }

    async insertSkippedMentions(
        records: NamedEntitySkippedMentionRecord[],
    ): Promise<void> {
        const rows: NamedEntitySkippedMentionInsert[] = records.map(
            (record) => ({
                content_entity_id: record.contentEntityId,
                search_chunk_id: record.searchChunkId,
                selector_content_entity_id: record.selectorContentEntityId,
                mention_text: record.mentionText,
                normalized_mention: record.normalizedMention,
                kind: record.kind,
                skip_reason: record.skipReason,
                candidate_named_entity_ids: record.candidateNamedEntityIds,
                resolver_rationale: record.resolverRationale,
                extraction_certainty: record.extractionCertainty,
                indexing_generation_id: record.indexingGenerationId,
            }),
        )
        const { error } = await this.db
            .from('named_entity_skipped_mentions')
            .insert(rows)
        if (error) {
            throw error
        }
    }

    async clearContentAssociations(contentEntityId: string): Promise<string[]> {
        const { data, error } = await this.db
            .from('content_entity_named_entities')
            .select('named_entity_id')
            .eq('content_entity_id', contentEntityId)
        if (error) {
            throw error
        }
        const previousNamedEntityIds = [
            ...new Set((data ?? []).map((row) => row.named_entity_id)),
        ]

        const { error: evidenceError } = await this.db
            .from('content_search_chunk_named_entities')
            .delete()
            .eq('content_entity_id', contentEntityId)
        if (evidenceError) {
            throw evidenceError
        }
        const { error: rollupError } = await this.db
            .from('content_entity_named_entities')
            .delete()
            .eq('content_entity_id', contentEntityId)
        if (rollupError) {
            throw rollupError
        }
        return previousNamedEntityIds
    }

    async upsertContentEntityRollups(
        records: ContentEntityNamedEntityRecord[],
    ): Promise<void> {
        const rows: ContentEntityNamedEntityInsert[] = records.map(
            (record) => ({
                content_entity_id: record.contentEntityId,
                named_entity_id: record.namedEntityId,
                extraction_certainty: record.extractionCertainty,
                evidence_count: record.evidenceCount,
            }),
        )
        const { error } = await this.db
            .from('content_entity_named_entities')
            .upsert(rows, {
                onConflict: 'content_entity_id,named_entity_id',
            })
        if (error) {
            throw error
        }
    }

    async insertEvidence(records: NamedEntityEvidenceRecord[]): Promise<void> {
        const rows: ContentSearchChunkNamedEntityInsert[] = records.map(
            (record) => ({
                content_entity_id: record.contentEntityId,
                search_chunk_id: record.searchChunkId,
                selector_content_entity_id: record.selectorContentEntityId,
                named_entity_id: record.namedEntityId,
                mention_text: record.mentionText,
                normalized_mention: record.normalizedMention,
                extraction_certainty: record.extractionCertainty,
            }),
        )
        const { error } = await this.db
            .from('content_search_chunk_named_entities')
            .insert(rows)
        if (error) {
            throw error
        }
    }

    async refreshUserRollupsForContent(params: {
        contentEntityId: string
        namedEntityIds: string[]
    }): Promise<void> {
        const { error } = await this.db.rpc(
            'refresh_user_named_entities_for_content',
            {
                p_content_entity_id: params.contentEntityId,
                p_named_entity_ids: params.namedEntityIds,
            },
        )
        if (error) {
            throw error
        }
    }
}

export type NamedEntitiesStorageInterface = Pick<
    NamedEntitiesStorage,
    keyof NamedEntitiesStorage
>
