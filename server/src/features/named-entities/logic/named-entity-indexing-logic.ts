import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../../functions/types'
import type { ContentBodiesWorkflow } from '../../content-bodies/types'
import { getErrorMessage } from '../../../functions/utils/error-message'
import type {
    ExtractedMention,
    ExtractionUnit,
    NamedEntityBatchLimits,
    NamedEntityExtractionChunk,
    NamedEntityResolutionWorkflow,
} from '../types'
import {
    dedupeNamedEntityMentions,
    extractNamedEntityBatch,
    isNamedEntityExtractionTimeoutError,
} from '../utils/extract-named-entity-batch'
import { buildNamedEntityExtractionPlan } from '../utils/extraction-plan'
import {
    isNamedEntityExtractionCertainty,
    normalizeNamedEntityText,
    type NamedEntityExtractionCertainty,
    type NamedEntityKind,
} from '@app/common/features/named-entities/types'

import {
    calculateRetryDelayMs,
    isObjectRecord,
    type ContentEntityRow,
    type ExtractionBatchJobRow,
    type NamedEntityIndexingJobRow,
    type SearchChunkRow,
    type StagedMentionRow,
} from './named-entity-indexing-types'

const DEFAULT_EXTRACTION_JOB_LIMIT = 10
const DEFAULT_EXTRACTION_BATCH_CONCURRENCY = 20

type NamedEntityIndexingLogicProps = BackendLogicProps<
    'namedEntitiesIndexing',
    'openRouter' | 'logger'
> & {
    contentBodies: ContentBodiesWorkflow
    batchLimits: NamedEntityBatchLimits
    batchLogging: { isVitest: boolean; verbose: boolean }
    resolution: NamedEntityResolutionWorkflow
}

async function patchContentEntityMetadata(params: {
    deps: NamedEntityIndexingLogicProps
    entityId: string
    indexingGenerationId: string
    metadataPatch: Record<string, unknown>
}): Promise<void> {
    const row = await loadContentEntity({
        deps: params.deps,
        entityId: params.entityId,
    })
    if (!row) {
        return
    }

    const currentMetadata = isObjectRecord(row.metadata) ? row.metadata : {}
    if (
        currentMetadata.named_entity_generation_id !==
        params.indexingGenerationId
    ) {
        return
    }

    // The whole metadata is rewritten, so offload any inline bodies first.
    const metadata = await params.deps.contentBodies.offloadMetadataBodies(
        params.entityId,
        {
            ...currentMetadata,
            ...params.metadataPatch,
        },
    )
    await params.deps.storage.namedEntitiesIndexing.updateContentEntityMetadata(
        {
            entityId: params.entityId,
            indexingGenerationId: params.indexingGenerationId,
            metadata,
        },
    )
}

async function loadContentEntity(params: {
    deps: NamedEntityIndexingLogicProps
    entityId: string
}): Promise<ContentEntityRow | null> {
    return params.deps.storage.namedEntitiesIndexing.loadContentEntity(
        params.entityId,
    )
}

function getCurrentNamedEntityGeneration(
    row: ContentEntityRow | null,
): string | null {
    const metadata = isObjectRecord(row?.metadata) ? row.metadata : {}
    return typeof metadata.named_entity_generation_id === 'string'
        ? metadata.named_entity_generation_id
        : null
}

async function isCurrentGeneration(params: {
    deps: NamedEntityIndexingLogicProps
    job: NamedEntityIndexingJobRow
}): Promise<boolean> {
    const row = await loadContentEntity({
        deps: params.deps,
        entityId: params.job.entity_id,
    })
    return (
        getCurrentNamedEntityGeneration(row) ===
        params.job.indexing_generation_id
    )
}

function getChunkRole(chunk: SearchChunkRow): string {
    const metadata = isObjectRecord(chunk.metadata) ? chunk.metadata : {}
    return typeof metadata.chunk_role === 'string'
        ? metadata.chunk_role
        : 'chunk'
}

function getSelectorContentEntityId(chunk: SearchChunkRow): string | undefined {
    const metadata = isObjectRecord(chunk.metadata) ? chunk.metadata : {}
    return typeof metadata.anchor_selector_content_id === 'string'
        ? metadata.anchor_selector_content_id
        : undefined
}

async function loadSearchChunks(params: {
    deps: NamedEntityIndexingLogicProps
    entityId: string
}): Promise<NamedEntityExtractionChunk[]> {
    const rows =
        await params.deps.storage.namedEntitiesIndexing.loadSearchChunks(
            params.entityId,
        )
    return rows.map((row) => {
        const chunk: SearchChunkRow = {
            id: row.id,
            chunk_type: row.chunkType,
            ordinal: row.ordinal,
            text: row.text,
            metadata: row.metadata,
        }
        return {
            type: getChunkRole(chunk),
            text: chunk.text,
            metadata: isObjectRecord(chunk.metadata)
                ? chunk.metadata
                : undefined,
            searchChunkId: chunk.id,
            sourceContentEntityId: getSelectorContentEntityId(chunk),
        }
    })
}

function serializeUnit(unit: ExtractionUnit): Record<string, unknown> {
    return {
        unitId: unit.unitId,
        text: unit.text,
        searchChunkId: unit.searchChunkId ?? null,
        selectorContentEntityId: unit.selectorContentEntityId ?? null,
        metadata: unit.metadata ?? null,
    }
}

function parseExtractionUnit(value: unknown): ExtractionUnit | null {
    if (
        !isObjectRecord(value) ||
        typeof value.unitId !== 'string' ||
        typeof value.text !== 'string'
    ) {
        return null
    }
    return {
        unitId: value.unitId,
        text: value.text,
        searchChunkId:
            typeof value.searchChunkId === 'string'
                ? value.searchChunkId
                : undefined,
        selectorContentEntityId:
            typeof value.selectorContentEntityId === 'string'
                ? value.selectorContentEntityId
                : undefined,
        metadata: isObjectRecord(value.metadata) ? value.metadata : undefined,
    }
}

function parseBatchUnits(value: unknown): ExtractionUnit[] {
    if (!Array.isArray(value)) {
        return []
    }
    return value.flatMap((item) => {
        const unit = parseExtractionUnit(item)
        return unit ? [unit] : []
    })
}

function summarizeExtractionUnitForTimeoutLog(
    unit: ExtractionUnit,
): Record<string, unknown> {
    return {
        unitId: unit.unitId,
        searchChunkId: unit.searchChunkId,
        selectorContentEntityId: unit.selectorContentEntityId,
        chars: unit.text.length,
    }
}

function logExtractionBatchTimeout(params: {
    logger: NamedEntityIndexingLogicProps['services']['logger']
    job: NamedEntityIndexingJobRow
    contentType: string
    batchJob: ExtractionBatchJobRow
    units: ExtractionUnit[]
}): void {
    params.logger.warn('Named entity extraction batch timed out', {
        contentEntityId: params.job.entity_id,
        parentJobId: params.job.id,
        indexingGenerationId: params.job.indexing_generation_id,
        batchJobId: params.batchJob.id,
        batchIndex: params.batchJob.batch_index,
        contentType: params.contentType,
        attempt: params.batchJob.attempts + 1,
        maxAttempts: params.batchJob.max_attempts,
        unitCount: params.units.length,
        charCount: params.units.reduce(
            (total, unit) => total + unit.text.length,
            0,
        ),
        units: params.units.map(summarizeExtractionUnitForTimeoutLog),
    })
}

function getExtractionBatchCharCount(units: ExtractionUnit[]): number {
    return units.reduce((total, unit) => total + unit.text.length, 0)
}

function logExtractionBatchTiming(params: {
    logging: NamedEntityIndexingLogicProps['batchLogging']
    logger: NamedEntityIndexingLogicProps['services']['logger']
    job: NamedEntityIndexingJobRow
    batchJob: ExtractionBatchJobRow
    units: ExtractionUnit[]
    status: 'started' | 'completed' | 'failed'
    durationMs?: number
    mentionCount?: number
    errorMessage?: string
}): void {
    if (
        params.logging.isVitest ||
        (params.status !== 'failed' && !params.logging.verbose)
    ) {
        return
    }
    params.logger.warn('Named entity extraction batch timing', {
        status: params.status,
        contentEntityId: params.job.entity_id,
        parentJobId: params.job.id,
        indexingGenerationId: params.job.indexing_generation_id,
        batchJobId: params.batchJob.id,
        batchIndex: params.batchJob.batch_index,
        attempt: params.batchJob.attempts + 1,
        maxAttempts: params.batchJob.max_attempts,
        unitCount: params.units.length,
        charCount: getExtractionBatchCharCount(params.units),
        durationMs: params.durationMs,
        mentionCount: params.mentionCount,
        errorMessage: params.errorMessage,
    })
}

async function loadPendingExtractionBatches(params: {
    deps: NamedEntityIndexingLogicProps
    job: NamedEntityIndexingJobRow
}): Promise<ExtractionBatchJobRow[]> {
    const rows =
        await params.deps.storage.namedEntitiesIndexing.loadPendingExtractionBatches(
            params.job.id,
        )
    return rows.map((row) => ({
        id: row.id,
        batch_index: row.batchIndex,
        units: row.units,
        attempts: row.attempts,
        max_attempts: row.maxAttempts,
    }))
}

async function getBatchStatusCounts(params: {
    deps: NamedEntityIndexingLogicProps
    job: NamedEntityIndexingJobRow
}): Promise<Map<string, number>> {
    return params.deps.storage.namedEntitiesIndexing.loadExtractionBatchStatusCounts(
        params.job.id,
    )
}

function buildContentRow(
    contentEntity: ContentEntityRow,
): Record<string, unknown> {
    return {
        id: contentEntity.id,
        type: contentEntity.type,
        ...(isObjectRecord(contentEntity.metadata)
            ? contentEntity.metadata
            : {}),
    }
}

async function loadClaimedExtractionJobs(params: {
    deps: NamedEntityIndexingLogicProps
    limit: number
}): Promise<NamedEntityIndexingJobRow[]> {
    const rows =
        await params.deps.storage.namedEntitiesIndexing.claimExtractionJobs(
            params.limit,
        )
    return rows.map((row) => ({
        id: row.id,
        entity_id: row.entityId,
        user_id: row.userId,
        indexing_generation_id: row.indexingGenerationId,
        status: row.status,
        attempts: row.attempts,
        max_attempts: row.maxAttempts,
    }))
}

async function loadClaimedResolutionJob(params: {
    deps: NamedEntityIndexingLogicProps
}): Promise<NamedEntityIndexingJobRow | null> {
    const row =
        await params.deps.storage.namedEntitiesIndexing.claimResolutionJob()
    return row
        ? {
              id: row.id,
              entity_id: row.entityId,
              user_id: row.userId,
              indexing_generation_id: row.indexingGenerationId,
              status: row.status,
              attempts: row.attempts,
              max_attempts: row.maxAttempts,
          }
        : null
}

function mapStagedMention(row: StagedMentionRow): ExtractedMention | null {
    if (
        typeof row.unit_id !== 'string' ||
        typeof row.mention_text !== 'string' ||
        typeof row.canonical_name_guess !== 'string' ||
        typeof row.kind !== 'string' ||
        typeof row.extraction_certainty !== 'string' ||
        !isNamedEntityExtractionCertainty(row.extraction_certainty)
    ) {
        return null
    }
    return {
        unitId: row.unit_id,
        mentionText: row.mention_text,
        canonicalNameGuess: row.canonical_name_guess,
        kind: row.kind as NamedEntityKind,
        extractionCertainty:
            row.extraction_certainty as NamedEntityExtractionCertainty,
    }
}

async function loadStagedMentions(params: {
    deps: NamedEntityIndexingLogicProps
    job: NamedEntityIndexingJobRow
}): Promise<ExtractedMention[]> {
    const rows =
        await params.deps.storage.namedEntitiesIndexing.loadStagedMentions(
            params.job.id,
        )
    return rows.flatMap((row) => {
        const mention = mapStagedMention({
            unit_id: row.unitId,
            mention_text: row.mentionText,
            canonical_name_guess: row.canonicalNameGuess,
            kind: row.kind,
            extraction_certainty: row.extractionCertainty,
        })
        return mention ? [mention] : []
    })
}

async function loadUnitsById(params: {
    deps: NamedEntityIndexingLogicProps
    job: NamedEntityIndexingJobRow
}): Promise<Map<string, ExtractionUnit>> {
    const unitGroups =
        await params.deps.storage.namedEntitiesIndexing.loadExtractionBatchUnits(
            params.job.id,
        )
    const units = unitGroups.flatMap(parseBatchUnits)
    return new Map(units.map((unit) => [unit.unitId, unit]))
}

function calculateNamedEntityExtractionBatchConcurrency(params: {
    claimedJobCount: number
    jobLimit: number
    batchConcurrency: number
}): number {
    const normalizedClaimedJobCount = Math.max(
        1,
        Math.trunc(params.claimedJobCount),
    )
    const normalizedJobLimit = Math.max(1, Math.trunc(params.jobLimit))
    const normalizedBatchConcurrency = Math.max(
        1,
        Math.trunc(params.batchConcurrency),
    )
    const globalConcurrencyBudget =
        normalizedJobLimit * normalizedBatchConcurrency

    return Math.max(
        1,
        Math.floor(globalConcurrencyBudget / normalizedClaimedJobCount),
    )
}

export class NamedEntityIndexingLogic extends Logic<
    NamedEntityIndexingLogicProps,
    Record<string, never>
> {
    constructor(deps: NamedEntityIndexingLogicProps) {
        super({ deps, initialState: {} })
    }

    async drainExtractionJobs(params: {
        limit?: number
        batchConcurrency?: number
    }): Promise<{ claimed: number; completed: number; failed: number }> {
        const deps = this.deps
        const limit = params.limit ?? DEFAULT_EXTRACTION_JOB_LIMIT
        const jobs = await loadClaimedExtractionJobs({
            deps,
            limit,
        })
        const batchConcurrency =
            params.batchConcurrency ?? DEFAULT_EXTRACTION_BATCH_CONCURRENCY
        const effectiveBatchConcurrency =
            calculateNamedEntityExtractionBatchConcurrency({
                claimedJobCount: jobs.length,
                jobLimit: limit,
                batchConcurrency,
            })
        const results = await Promise.all(
            jobs.map((job) =>
                this.drainNamedEntityExtractionJob({
                    job,
                    batchConcurrency: effectiveBatchConcurrency,
                }),
            ),
        )

        return {
            claimed: jobs.length,
            completed: results.filter((result) => result === 'completed')
                .length,
            failed: results.filter((result) => result === 'failed').length,
        }
    }

    async drainResolutionJobs(): Promise<{
        claimed: number
        completed: number
        failed: number
    }> {
        const deps = this.deps
        const job = await loadClaimedResolutionJob({ deps })
        if (!job) {
            return {
                claimed: 0,
                completed: 0,
                failed: 0,
            }
        }

        try {
            const didComplete = await this.processResolutionJob({
                job,
            })
            return {
                claimed: 1,
                completed: didComplete ? 1 : 0,
                failed: 0,
            }
        } catch (error) {
            const message = await getErrorMessage(error)
            this.deps.services.logger.error(
                'Named entity resolution job error',
                { error },
            )
            await this.failOrRetryParentJob({
                job,
                errorMessage: message,
            })
            return {
                claimed: 1,
                completed: 0,
                failed: 1,
            }
        }
    }

    private async drainNamedEntityExtractionJob(params: {
        job: NamedEntityIndexingJobRow
        batchConcurrency: number
    }): Promise<'completed' | 'failed' | 'incomplete'> {
        try {
            const didComplete = await this.processExtractionJob({
                job: params.job,
                batchConcurrency: params.batchConcurrency,
            })
            return didComplete ? 'completed' : 'incomplete'
        } catch (error) {
            const message = await getErrorMessage(error)
            this.deps.services.logger.error(
                'Named entity extraction job error',
                { error },
            )
            await this.failOrRetryParentJob({
                job: params.job,
                errorMessage: message,
            })
            return 'failed'
        }
    }

    private async processExtractionJob(params: {
        job: NamedEntityIndexingJobRow
        batchConcurrency: number
    }): Promise<boolean> {
        const deps = this.deps
        const contentEntity = await loadContentEntity({
            deps,
            entityId: params.job.entity_id,
        })
        if (!contentEntity) {
            await this.cancelStaleJob({
                job: params.job,
                reason: 'Content entity no longer exists',
            })
            return false
        }

        if (!(await isCurrentGeneration({ deps, job: params.job }))) {
            await this.cancelStaleJob({
                job: params.job,
                reason: 'Named entity indexing generation is stale',
            })
            return false
        }

        await patchContentEntityMetadata({
            deps,
            entityId: params.job.entity_id,
            indexingGenerationId: params.job.indexing_generation_id,
            metadataPatch: {
                named_entity_status: 'extracting',
                named_entity_error: null,
            },
        })

        await this.ensureExtractionBatchJobs({
            job: params.job,
            contentEntity,
        })
        await deps.storage.namedEntitiesIndexing.resetRunningExtractionBatches(
            params.job.id,
        )

        const pendingBatches = await loadPendingExtractionBatches({
            deps,
            job: params.job,
        })
        for (
            let index = 0;
            index < pendingBatches.length;
            index += params.batchConcurrency
        ) {
            const group = pendingBatches.slice(
                index,
                index + params.batchConcurrency,
            )
            const results = await Promise.allSettled(
                group.map((batchJob) =>
                    this.processExtractionBatch({
                        job: params.job,
                        contentType: contentEntity.type,
                        batchJob,
                    }),
                ),
            )
            const failedBatchStates: Array<{
                message: string
                failedPermanently: boolean
            }> = []
            for (const [resultIndex, result] of results.entries()) {
                if (result.status === 'fulfilled') {
                    continue
                }
                const batchJob = group[resultIndex]
                const message = await getErrorMessage(result.reason)
                deps.services.logger.error(
                    'Named entity extraction batch error',
                    {
                        error: result.reason,
                    },
                )
                const failedPermanently = await this.failOrRetryBatchJob({
                    batchJob,
                    errorMessage: message,
                })
                failedBatchStates.push({
                    message,
                    failedPermanently,
                })
            }

            if (failedBatchStates.length > 0) {
                const permanentlyFailedBatch = failedBatchStates.find(
                    (state) => state.failedPermanently,
                )
                if (permanentlyFailedBatch) {
                    await this.failOrRetryParentJob({
                        job: params.job,
                        errorMessage: permanentlyFailedBatch.message,
                    })
                    return false
                }
                const storage = deps.storage.namedEntitiesIndexing
                // Unattempted batches must not bypass the scheduled backoff.
                const retryAt =
                    await storage.loadNextPendingExtractionBatchRetryAt(
                        params.job.id,
                        { nullsFirst: false },
                    )
                const lastError = failedBatchStates
                    .map((state) => state.message)
                    .join('\n')
                await deps.storage.namedEntitiesIndexing.updateIndexingJob(
                    params.job.id,
                    {
                        status: 'pending_extraction',
                        last_error: lastError,
                        next_retry_at: retryAt,
                    },
                )
                return false
            }
        }

        const counts = await getBatchStatusCounts({
            deps,
            job: params.job,
        })
        if ((counts.get('failed') ?? 0) > 0) {
            await this.failOrRetryParentJob({
                job: params.job,
                errorMessage:
                    'One or more named entity extraction batches failed',
            })
            return false
        }
        if ((counts.get('pending') ?? 0) > 0) {
            const storage = deps.storage.namedEntitiesIndexing
            const retryAt = await storage.loadNextPendingExtractionBatchRetryAt(
                params.job.id,
            )
            await storage.updateIndexingJob(params.job.id, {
                status: 'pending_extraction',
                next_retry_at: retryAt,
            })
            return false
        }
        if ((counts.get('running') ?? 0) > 0) {
            return false
        }

        await this.markExtractionComplete(params.job)
        return true
    }

    private async processResolutionJob(params: {
        job: NamedEntityIndexingJobRow
    }): Promise<boolean> {
        const deps = this.deps
        const contentEntity = await loadContentEntity({
            deps,
            entityId: params.job.entity_id,
        })
        if (!contentEntity) {
            await this.cancelStaleJob({
                job: params.job,
                reason: 'Content entity no longer exists',
            })
            return false
        }

        if (!(await isCurrentGeneration({ deps, job: params.job }))) {
            await this.cancelStaleJob({
                job: params.job,
                reason: 'Named entity indexing generation is stale',
            })
            return false
        }

        await patchContentEntityMetadata({
            deps,
            entityId: params.job.entity_id,
            indexingGenerationId: params.job.indexing_generation_id,
            metadataPatch: {
                named_entity_status: 'resolving',
                named_entity_error: null,
            },
        })

        const contentRow = buildContentRow(contentEntity)
        const unitsById = await loadUnitsById({
            deps,
            job: params.job,
        })
        const mentions = dedupeNamedEntityMentions(
            await loadStagedMentions({ deps, job: params.job }),
        )
        const resolutionResult = await deps.resolution.resolveMentions({
            userId: params.job.user_id,
            contentRow,
            mentions,
            unitsById,
        })
        if (!(await isCurrentGeneration({ deps, job: params.job }))) {
            await this.cancelStaleJob({
                job: params.job,
                reason: 'Named entity indexing generation became stale',
            })
            return false
        }

        await deps.resolution.persistResolution({
            userId: params.job.user_id,
            contentEntityId: params.job.entity_id,
            contentRow,
            unitsById,
            resolvedMentions: resolutionResult.resolvedMentions,
            skippedMentions: resolutionResult.skippedMentions,
        })
        await this.completeJob(params.job)
        deps.services.logger.warn('Named entity resolution completed', {
            contentEntityId: params.job.entity_id,
            mentionCount: mentions.length,
            resolvedCount: resolutionResult.resolvedMentions.length,
            skippedCount: resolutionResult.skippedMentions.length,
        })
        return true
    }

    private async ensureExtractionBatchJobs({
        job,
        contentEntity,
    }: {
        job: NamedEntityIndexingJobRow
        contentEntity: ContentEntityRow
    }): Promise<void> {
        const storage = this.deps.storage.namedEntitiesIndexing
        if (await storage.hasExtractionBatchJobs(job.id)) {
            return
        }

        const chunks = await loadSearchChunks({
            deps: this.deps,
            entityId: job.entity_id,
        })
        const contentRow = buildContentRow(contentEntity)
        const plan = buildNamedEntityExtractionPlan({
            batchLimits: this.deps.batchLimits,
            contentRow,
            chunks,
        })

        this.deps.services.logger.warn('Named entity extraction prepared', {
            contentEntityId: job.entity_id,
            extractionClass: plan.extractionClass,
            chunkCount: plan.chunkCount,
            charCount: plan.totalChars,
            batchCount: plan.batches.length,
            selectedUnitCount: plan.selectedUnits.length,
            selectedCharCount: plan.selectedChars,
            prefilterSkippedUnits: plan.prefilterSkippedUnits,
            prefilterSkipReasons: plan.prefilterSkipReasons,
        })

        if (plan.batches.length === 0) {
            return
        }

        await storage.insertExtractionBatchJobs(
            plan.batches.map((batch, index) => ({
                parentJobId: job.id,
                contentEntityId: job.entity_id,
                userId: job.user_id,
                batchIndex: index,
                units: batch.map(serializeUnit),
                status: 'pending',
                attempts: 0,
                maxAttempts: job.max_attempts,
            })),
        )
    }

    private async markExtractionComplete(
        job: NamedEntityIndexingJobRow,
    ): Promise<void> {
        await this.deps.storage.namedEntitiesIndexing.updateIndexingJob(
            job.id,
            {
                status: 'pending_resolution',
                extraction_finished_at: new Date().toISOString(),
                last_error: null,
                next_retry_at: null,
            },
        )

        await patchContentEntityMetadata({
            deps: this.deps,
            entityId: job.entity_id,
            indexingGenerationId: job.indexing_generation_id,
            metadataPatch: {
                named_entity_status: 'pending_resolution',
                named_entity_error: null,
            },
        })
    }

    private async completeJob(job: NamedEntityIndexingJobRow): Promise<void> {
        const now = new Date().toISOString()
        await this.deps.storage.namedEntitiesIndexing.updateIndexingJob(
            job.id,
            {
                status: 'completed',
                resolution_finished_at: now,
                finished_at: now,
                last_error: null,
                next_retry_at: null,
            },
        )

        await patchContentEntityMetadata({
            deps: this.deps,
            entityId: job.entity_id,
            indexingGenerationId: job.indexing_generation_id,
            metadataPatch: {
                named_entity_status: 'completed',
                named_entity_error: null,
                named_entity_completed_at: now,
            },
        })
    }

    private async cancelStaleJob({
        job,
        reason,
    }: {
        job: NamedEntityIndexingJobRow
        reason: string
    }): Promise<void> {
        await this.deps.storage.namedEntitiesIndexing.updateIndexingJob(
            job.id,
            {
                status: 'cancelled',
                finished_at: new Date().toISOString(),
                last_error: reason,
                next_retry_at: null,
            },
        )
    }

    private async failOrRetryParentJob({
        job,
        errorMessage,
    }: {
        job: NamedEntityIndexingJobRow
        errorMessage: string
    }): Promise<void> {
        const nextAttempt = job.attempts + 1
        const shouldFailPermanently = nextAttempt >= job.max_attempts
        const retryAt = shouldFailPermanently
            ? null
            : new Date(
                  Date.now() + calculateRetryDelayMs(nextAttempt),
              ).toISOString()

        await this.deps.storage.namedEntitiesIndexing.updateIndexingJob(
            job.id,
            {
                status: shouldFailPermanently ? 'failed' : 'pending_extraction',
                attempts: nextAttempt,
                last_error: errorMessage,
                next_retry_at: retryAt,
                finished_at: shouldFailPermanently
                    ? new Date().toISOString()
                    : null,
            },
        )

        await patchContentEntityMetadata({
            deps: this.deps,
            entityId: job.entity_id,
            indexingGenerationId: job.indexing_generation_id,
            metadataPatch: {
                named_entity_status: shouldFailPermanently
                    ? 'failed'
                    : 'queued',
                named_entity_error: errorMessage,
            },
        })
    }

    private async failOrRetryBatchJob({
        batchJob,
        errorMessage,
    }: {
        batchJob: ExtractionBatchJobRow
        errorMessage: string
    }): Promise<boolean> {
        const nextAttempt = batchJob.attempts + 1
        const failedPermanently = nextAttempt >= batchJob.max_attempts
        const retryAt = failedPermanently
            ? null
            : new Date(
                  Date.now() + calculateRetryDelayMs(nextAttempt),
              ).toISOString()

        await this.deps.storage.namedEntitiesIndexing.updateExtractionBatchJob(
            batchJob.id,
            {
                status: failedPermanently ? 'failed' : 'pending',
                attempts: nextAttempt,
                last_error: errorMessage,
                next_retry_at: retryAt,
                finished_at: failedPermanently
                    ? new Date().toISOString()
                    : null,
            },
        )

        return failedPermanently
    }

    private async processExtractionBatch({
        job,
        contentType,
        batchJob,
    }: {
        job: NamedEntityIndexingJobRow
        contentType: string
        batchJob: ExtractionBatchJobRow
    }): Promise<void> {
        const storage = this.deps.storage.namedEntitiesIndexing
        const units = parseBatchUnits(batchJob.units)
        const startedAt = Date.now()
        logExtractionBatchTiming({
            logger: this.deps.services.logger,
            logging: this.deps.batchLogging,
            job,
            batchJob,
            units,
            status: 'started',
        })
        await storage.updateExtractionBatchJob(batchJob.id, {
            status: 'running',
            started_at: new Date().toISOString(),
            finished_at: null,
            last_error: null,
            next_retry_at: null,
        })

        await storage.clearStagedMentions(batchJob.id)

        let mentions: ExtractedMention[]
        try {
            mentions = await extractNamedEntityBatch({
                openRouter: this.deps.services.openRouter,
                contentType,
                batch: units,
            })
        } catch (error) {
            logExtractionBatchTiming({
                logger: this.deps.services.logger,
                logging: this.deps.batchLogging,
                job,
                batchJob,
                units,
                status: 'failed',
                durationMs: Date.now() - startedAt,
                errorMessage: await getErrorMessage(error),
            })
            if (isNamedEntityExtractionTimeoutError(error)) {
                logExtractionBatchTimeout({
                    logger: this.deps.services.logger,
                    job,
                    contentType,
                    batchJob,
                    units,
                })
            }
            throw error
        }
        const unitsById = new Map(units.map((unit) => [unit.unitId, unit]))
        const rows = mentions.flatMap((mention) => {
            const unit = unitsById.get(mention.unitId)
            if (!unit) {
                return []
            }
            return [
                {
                    parentJobId: job.id,
                    batchJobId: batchJob.id,
                    contentEntityId: job.entity_id,
                    searchChunkId: unit.searchChunkId ?? null,
                    selectorContentEntityId:
                        unit.selectorContentEntityId ?? null,
                    unitId: mention.unitId,
                    mentionText: mention.mentionText,
                    normalizedMention: normalizeNamedEntityText(
                        mention.mentionText,
                    ),
                    canonicalNameGuess: mention.canonicalNameGuess,
                    kind: mention.kind,
                    extractionCertainty: mention.extractionCertainty,
                },
            ]
        })

        if (rows.length > 0) {
            await storage.insertStagedMentions(rows)
        }

        await storage.updateExtractionBatchJob(batchJob.id, {
            status: 'completed',
            finished_at: new Date().toISOString(),
            last_error: null,
            next_retry_at: null,
        })
        logExtractionBatchTiming({
            logger: this.deps.services.logger,
            logging: this.deps.batchLogging,
            job,
            batchJob,
            units,
            status: 'completed',
            durationMs: Date.now() - startedAt,
            mentionCount: mentions.length,
        })
    }
}
