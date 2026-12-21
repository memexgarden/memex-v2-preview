import type { Database, Json } from '@app/common/storage/database.types'
import { requireSearchChunkText } from '@app/common/features/search/utils/search-chunk-text'
import type { BackendDatabaseClient } from '../../../types/database'

type NamedEntityIndexingJobUpdate =
    Database['public']['Tables']['named_entity_indexing_jobs']['Update']
type ExtractionBatchJobInsert =
    Database['public']['Tables']['named_entity_extraction_batch_jobs']['Insert']
type ExtractionBatchJobUpdate =
    Database['public']['Tables']['named_entity_extraction_batch_jobs']['Update']
type StagedMentionInsert =
    Database['public']['Tables']['named_entity_staged_mentions']['Insert']

const STAGED_MENTIONS_PAGE_SIZE = 1000

export type NamedEntityIndexingJob = {
    id: string
    entityId: string
    userId: string
    indexingGenerationId: string
    status: string
    attempts: number
    maxAttempts: number
}

export type ContentEntityRecord = {
    id: string
    type: string
    metadata: unknown
}

export type SearchChunkRecord = {
    id: string
    chunkType: string
    ordinal: number
    text: string
    metadata: unknown
}

export type ExtractionBatchJob = {
    id: string
    batchIndex: number
    units: unknown
    attempts: number
    maxAttempts: number
}

export type StagedMentionRecord = {
    unitId: string
    mentionText: string
    canonicalNameGuess: string
    kind: string
    extractionCertainty: string
}

export type ExtractionBatchJobRecord = {
    parentJobId: string
    contentEntityId: string
    userId: string
    batchIndex: number
    units: unknown
    status: string
    attempts: number
    maxAttempts: number
}

export type StagedMentionWrite = {
    parentJobId: string
    batchJobId: string
    contentEntityId: string
    searchChunkId: string | null
    selectorContentEntityId: string | null
    unitId: string
    mentionText: string
    normalizedMention: string
    canonicalNameGuess: string
    kind: string
    extractionCertainty: string
}

export class NamedEntityIndexingStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async loadContentEntity(
        entityId: string,
    ): Promise<ContentEntityRecord | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, metadata')
            .eq('id', entityId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
            ? { id: data.id, type: data.type, metadata: data.metadata }
            : null
    }

    async updateContentEntityMetadata(params: {
        entityId: string
        indexingGenerationId: string
        metadata: Record<string, unknown>
    }): Promise<void> {
        const { error } = await this.db
            .from('content_entities')
            .update({ metadata: params.metadata as Json })
            .eq('id', params.entityId)
            .eq(
                'metadata->>named_entity_generation_id',
                params.indexingGenerationId,
            )
        if (error) {
            throw error
        }
    }

    async loadSearchChunks(entityId: string): Promise<SearchChunkRecord[]> {
        const { data, error } = await this.db
            .from('content_search_chunks')
            .select('id, chunk_type, ordinal, text:chunk_text, metadata')
            .eq('content_entity_id', entityId)
            .order('ordinal', { ascending: true })
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => ({
            id: row.id,
            chunkType: row.chunk_type,
            ordinal: row.ordinal,
            text: requireSearchChunkText(row),
            metadata: row.metadata,
        }))
    }

    async hasExtractionBatchJobs(parentJobId: string): Promise<boolean> {
        const { data, error } = await this.db
            .from('named_entity_extraction_batch_jobs')
            .select('id')
            .eq('parent_job_id', parentJobId)
            .limit(1)
        if (error) {
            throw error
        }
        return (data?.length ?? 0) > 0
    }

    async insertExtractionBatchJobs(
        records: ExtractionBatchJobRecord[],
    ): Promise<void> {
        const rows: ExtractionBatchJobInsert[] = records.map((record) => ({
            parent_job_id: record.parentJobId,
            content_entity_id: record.contentEntityId,
            user_id: record.userId,
            batch_index: record.batchIndex,
            units: record.units as Json,
            status: record.status,
            attempts: record.attempts,
            max_attempts: record.maxAttempts,
        }))
        const { error } = await this.db
            .from('named_entity_extraction_batch_jobs')
            .insert(rows)
        if (error) {
            throw error
        }
    }

    async updateIndexingJob(
        jobId: string,
        update: NamedEntityIndexingJobUpdate,
    ): Promise<void> {
        const { error } = await this.db
            .from('named_entity_indexing_jobs')
            .update(update)
            .eq('id', jobId)
        if (error) {
            throw error
        }
    }

    async updateExtractionBatchJob(
        batchJobId: string,
        update: ExtractionBatchJobUpdate,
    ): Promise<void> {
        const { error } = await this.db
            .from('named_entity_extraction_batch_jobs')
            .update(update)
            .eq('id', batchJobId)
        if (error) {
            throw error
        }
    }

    async clearStagedMentions(batchJobId: string): Promise<void> {
        const { error } = await this.db
            .from('named_entity_staged_mentions')
            .delete()
            .eq('batch_job_id', batchJobId)
        if (error) {
            throw error
        }
    }

    async insertStagedMentions(records: StagedMentionWrite[]): Promise<void> {
        const rows: StagedMentionInsert[] = records.map((record) => ({
            parent_job_id: record.parentJobId,
            batch_job_id: record.batchJobId,
            content_entity_id: record.contentEntityId,
            search_chunk_id: record.searchChunkId,
            selector_content_entity_id: record.selectorContentEntityId,
            unit_id: record.unitId,
            mention_text: record.mentionText,
            normalized_mention: record.normalizedMention,
            canonical_name_guess: record.canonicalNameGuess,
            kind: record.kind,
            extraction_certainty: record.extractionCertainty,
        }))
        const { error } = await this.db
            .from('named_entity_staged_mentions')
            .insert(rows)
        if (error) {
            throw error
        }
    }

    async loadPendingExtractionBatches(
        parentJobId: string,
    ): Promise<ExtractionBatchJob[]> {
        const now = new Date().toISOString()
        const { data, error } = await this.db
            .from('named_entity_extraction_batch_jobs')
            .select('id, batch_index, units, attempts, max_attempts')
            .eq('parent_job_id', parentJobId)
            .eq('status', 'pending')
            .or(`next_retry_at.is.null,next_retry_at.lte.${now}`)
            .order('batch_index', { ascending: true })
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => ({
            id: row.id,
            batchIndex: row.batch_index,
            units: row.units,
            attempts: row.attempts,
            maxAttempts: row.max_attempts,
        }))
    }

    async loadNextPendingExtractionBatchRetryAt(
        parentJobId: string,
        { nullsFirst = true }: { nullsFirst?: boolean } = {},
    ): Promise<string | null> {
        const { data, error } = await this.db
            .from('named_entity_extraction_batch_jobs')
            .select('next_retry_at')
            .eq('parent_job_id', parentJobId)
            .eq('status', 'pending')
            .order('next_retry_at', { ascending: true, nullsFirst })
            .limit(1)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data?.next_retry_at ?? null
    }

    async resetRunningExtractionBatches(parentJobId: string): Promise<void> {
        const { error } = await this.db
            .from('named_entity_extraction_batch_jobs')
            .update({
                status: 'pending',
                last_error:
                    'Recovered stale running batch after parent reclaim',
                next_retry_at: null,
            })
            .eq('parent_job_id', parentJobId)
            .eq('status', 'running')
        if (error) {
            throw error
        }
    }

    async loadExtractionBatchStatusCounts(
        parentJobId: string,
    ): Promise<Map<string, number>> {
        const { data, error } = await this.db
            .from('named_entity_extraction_batch_jobs')
            .select('status')
            .eq('parent_job_id', parentJobId)
        if (error) {
            throw error
        }
        const counts = new Map<string, number>()
        for (const row of data ?? []) {
            counts.set(row.status, (counts.get(row.status) ?? 0) + 1)
        }
        return counts
    }

    async claimExtractionJobs(
        limit: number,
    ): Promise<NamedEntityIndexingJob[]> {
        const { data, error } = await this.db.rpc(
            'claim_named_entity_extraction_jobs',
            { p_limit: limit },
        )
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => ({
            id: row.job_id,
            entityId: row.entity_id,
            userId: row.user_id,
            indexingGenerationId: row.indexing_generation_id,
            status: 'extracting',
            attempts: row.attempts,
            maxAttempts: row.max_attempts,
        }))
    }

    async claimResolutionJob(): Promise<NamedEntityIndexingJob | null> {
        const { data, error } = await this.db.rpc(
            'claim_named_entity_resolution_job',
            {},
        )
        if (error) {
            throw error
        }
        const row = data?.[0]
        return row
            ? {
                  id: row.job_id,
                  entityId: row.entity_id,
                  userId: row.user_id,
                  indexingGenerationId: row.indexing_generation_id,
                  status: 'resolving',
                  attempts: row.attempts,
                  maxAttempts: row.max_attempts,
              }
            : null
    }

    async loadStagedMentions(
        parentJobId: string,
    ): Promise<StagedMentionRecord[]> {
        const mentions: StagedMentionRecord[] = []
        let afterId: string | undefined
        for (;;) {
            let query = this.db
                .from('named_entity_staged_mentions')
                .select(
                    'id, unit_id, mention_text, canonical_name_guess, kind, extraction_certainty',
                )
                .eq('parent_job_id', parentJobId)
                .order('id', { ascending: true })
                .limit(STAGED_MENTIONS_PAGE_SIZE)
            if (afterId !== undefined) {
                query = query.gt('id', afterId)
            }
            const { data, error } = await query
            if (error) {
                throw error
            }
            // The server can cap a page below the requested limit.
            if (!data?.length) {
                return mentions
            }
            for (const row of data) {
                mentions.push({
                    unitId: row.unit_id,
                    mentionText: row.mention_text,
                    canonicalNameGuess: row.canonical_name_guess,
                    kind: row.kind,
                    extractionCertainty: row.extraction_certainty,
                })
                afterId = row.id
            }
        }
    }

    async loadExtractionBatchUnits(parentJobId: string): Promise<unknown[]> {
        const { data, error } = await this.db
            .from('named_entity_extraction_batch_jobs')
            .select('units')
            .eq('parent_job_id', parentJobId)
            .order('batch_index', { ascending: true })
        if (error) {
            throw error
        }
        return (data ?? []).map((row) => row.units)
    }
}

export type NamedEntityIndexingStorageInterface = Pick<
    NamedEntityIndexingStorage,
    keyof NamedEntityIndexingStorage
>
