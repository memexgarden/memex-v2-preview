import { normalizeNamedEntityText } from '@app/common/features/named-entities/types'
import type { BackendSentryCaptureOptions } from '../../error-handling/types'
import type { QdrantNamedEntitiesSyncStorageInterface } from '../storage/qdrant-named-entities-sync-storage'
import type {
    QdrantAliasPointPayload,
    QdrantNamedEntityAliasRecord,
    QdrantNamedEntitiesStorageInterface,
} from '../storage/qdrant-named-entities-storage'

const DEFAULT_QUEUE_BATCH_SIZE = 500
const MAX_QUEUE_BATCH_SIZE = 1000
const DEFAULT_BACKFILL_PAGE_SIZE = 500
const MAX_BACKFILL_PAGE_SIZE = 1000
const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type CaptureBackendSentryException = (
    error: unknown,
    options: BackendSentryCaptureOptions,
) => void

export interface DrainNamedEntityAliasesResult {
    processed: number
    upserted: number
    deleted: number
    batches: number
}

export interface NamedEntityAliasesBackfillInput {
    pageSize?: number
    cursor?: string | null
    restart?: boolean
    maxPages?: number
    pruneStale?: boolean
    force?: boolean
    shouldStop?: () => boolean
}

export interface NamedEntityAliasesBackfillResult {
    done: boolean
    cursor: string | null
    pagesProcessed: number
    aliasesScanned: number
    aliasesUpserted: number
    aliasesUnchanged: number
    stalePointsScanned: number
    stalePointsDeleted: number
    postgresAliasCount: number
    qdrantPointCount: number
}

export interface NamedEntityAliasesSyncStatus {
    collection: string
    pendingQueueCount: number
    postgresAliasCount: number
    qdrantPointCount: number
    backfillCursor: string | null
    backfillCompletedAt: string | null
}

function payloadMatchesAlias(
    payload: QdrantAliasPointPayload | undefined,
    record: QdrantNamedEntityAliasRecord,
): boolean {
    if (!payload) {
        return false
    }
    const normalized =
        record.normalizedAlias || normalizeNamedEntityText(record.alias)
    return (
        payload.named_entity_id === record.namedEntityId &&
        payload.alias === record.alias &&
        payload.normalized_alias === normalized &&
        payload.alias_text === normalized &&
        payload.kind === record.kind &&
        payload.extraction_certainty === record.extractionCertainty &&
        payload.is_primary === record.isPrimary
    )
}

function validatePageSize(
    value: number | undefined,
    defaultSize: number,
    maxSize: number,
): number {
    if (value === undefined) {
        return defaultSize
    }
    if (!Number.isInteger(value) || value < 1 || value > maxSize) {
        throw new Error(
            `Named-entity alias sync pageSize must be an integer between 1 and ${maxSize}`,
        )
    }
    return value
}

export class QdrantNamedEntitiesSyncLogic {
    constructor(
        private readonly deps: {
            storage: QdrantNamedEntitiesSyncStorageInterface
            qdrant: QdrantNamedEntitiesStorageInterface
            captureBackendSentryException?: CaptureBackendSentryException
        },
    ) {}

    async initialize(): Promise<void> {
        try {
            await this.deps.qdrant.ensureCollection()
        } catch (error) {
            this.captureError(
                error,
                'named-entities.qdrant-alias-sync.initialize',
            )
            throw error
        }
    }

    async drainQueue(
        input: {
            batchSize?: number
            shouldStop?: () => boolean
        } = {},
    ): Promise<DrainNamedEntityAliasesResult> {
        const batchSize = validatePageSize(
            input.batchSize,
            DEFAULT_QUEUE_BATCH_SIZE,
            MAX_QUEUE_BATCH_SIZE,
        )
        const result: DrainNamedEntityAliasesResult = {
            processed: 0,
            upserted: 0,
            deleted: 0,
            batches: 0,
        }

        try {
            while (!input.shouldStop?.()) {
                const batch = await this.deps.storage.listQueueBatch(batchSize)
                if (batch.length === 0) {
                    break
                }

                const aliasIds = batch.map((item) => item.aliasId)
                const existingAliases =
                    await this.deps.storage.getAliasesByIds(aliasIds)
                const existingIds = new Set(
                    existingAliases.map((alias) => alias.id),
                )
                const missingIds = aliasIds.filter((id) => !existingIds.has(id))

                if (existingAliases.length > 0) {
                    await this.deps.qdrant.upsertAliases(existingAliases)
                }
                if (missingIds.length > 0) {
                    await this.deps.qdrant.deleteByAliasIds(missingIds)
                }

                await this.deps.storage.ackQueueBatch(batch)

                result.processed += batch.length
                result.upserted += existingAliases.length
                result.deleted += missingIds.length
                result.batches += 1

                if (batch.length < batchSize) {
                    break
                }
            }
            return result
        } catch (error) {
            this.captureError(error, 'named-entities.qdrant-alias-sync.drain', {
                processed: result.processed,
                upserted: result.upserted,
                deleted: result.deleted,
                batches: result.batches,
            })
            throw error
        }
    }

    async syncAfterMerge(input: {
        sourceEntityId: string
        targetEntityId: string
    }): Promise<{
        sourceEntityId: string
        targetEntityId: string
        targetAliasesUpserted: number
    }> {
        try {
            await this.deps.qdrant.ensureCollection()
            await this.deps.qdrant.deleteByNamedEntityIds([
                input.sourceEntityId,
            ])
            const targetAliases =
                await this.deps.storage.getAliasesByNamedEntityIds([
                    input.targetEntityId,
                ])
            if (targetAliases.length > 0) {
                await this.deps.qdrant.upsertAliases(targetAliases)
            }
            return {
                sourceEntityId: input.sourceEntityId,
                targetEntityId: input.targetEntityId,
                targetAliasesUpserted: targetAliases.length,
            }
        } catch (error) {
            this.captureError(error, 'named-entities.qdrant-alias-sync.merge', {
                sourceEntityId: input.sourceEntityId,
                targetEntityId: input.targetEntityId,
            })
            throw error
        }
    }

    async backfill(
        input: NamedEntityAliasesBackfillInput = {},
    ): Promise<NamedEntityAliasesBackfillResult> {
        const pageSize = validatePageSize(
            input.pageSize,
            DEFAULT_BACKFILL_PAGE_SIZE,
            MAX_BACKFILL_PAGE_SIZE,
        )
        if (
            input.maxPages !== undefined &&
            (!Number.isInteger(input.maxPages) || input.maxPages < 1)
        ) {
            throw new Error(
                'Named-entity alias backfill maxPages must be a positive integer',
            )
        }
        if (
            input.cursor !== undefined &&
            input.cursor !== null &&
            !UUID_RE.test(input.cursor)
        ) {
            throw new Error(
                'Named-entity alias backfill cursor must be a valid UUID',
            )
        }

        let cursor: string | null = null
        let pagesProcessed = 0
        let aliasesScanned = 0
        let aliasesUpserted = 0
        let aliasesUnchanged = 0
        let stalePointsScanned = 0
        let stalePointsDeleted = 0
        let reachedEnd = false

        try {
            await this.deps.qdrant.ensureCollection({ force: true })

            if (input.restart) {
                cursor = null
                await this.deps.storage.saveBackfillState({
                    backfillCursor: null,
                    backfillCompletedAt: null,
                })
            } else if (input.cursor !== undefined) {
                cursor = input.cursor
            } else {
                const state = await this.deps.storage.getBackfillState()
                cursor = state.backfillCursor
            }

            while (
                !input.shouldStop?.() &&
                (input.maxPages === undefined ||
                    pagesProcessed < input.maxPages)
            ) {
                const page = await this.deps.storage.listAliasesPage({
                    afterId: cursor,
                    limit: pageSize,
                })
                if (page.length === 0) {
                    reachedEnd = true
                    break
                }

                let toUpsert: QdrantNamedEntityAliasRecord[]
                if (input.force) {
                    toUpsert = page
                } else {
                    const existingPayloads =
                        await this.deps.qdrant.retrieveAliasPayloads(
                            page.map((record) => record.id),
                        )
                    toUpsert = page.filter(
                        (record) =>
                            !payloadMatchesAlias(
                                existingPayloads.get(record.id),
                                record,
                            ),
                    )
                }

                if (toUpsert.length > 0) {
                    await this.deps.qdrant.upsertAliases(toUpsert)
                }

                aliasesScanned += page.length
                aliasesUpserted += toUpsert.length
                aliasesUnchanged += page.length - toUpsert.length
                pagesProcessed += 1
                cursor = page[page.length - 1]!.id

                await this.deps.storage.saveBackfillState({
                    backfillCursor: cursor,
                })

                if (page.length < pageSize) {
                    reachedEnd = true
                    break
                }
            }

            if (
                reachedEnd &&
                input.pruneStale !== false &&
                !input.shouldStop?.()
            ) {
                let scrollOffset: string | number | null = null
                const staleIdsToDelete: string[] = []
                while (!input.shouldStop?.()) {
                    const scrollPage = await this.deps.qdrant.scrollAliasIds({
                        offset: scrollOffset,
                        limit: pageSize,
                    })
                    if (scrollPage.ids.length > 0) {
                        stalePointsScanned += scrollPage.ids.length
                        const existingIds =
                            await this.deps.storage.getExistingAliasIds(
                                scrollPage.ids,
                            )
                        for (const id of scrollPage.ids) {
                            if (!existingIds.has(id)) {
                                staleIdsToDelete.push(id)
                            }
                        }
                    }
                    if (scrollPage.nextOffset === null) {
                        break
                    }
                    scrollOffset = scrollPage.nextOffset
                }

                if (staleIdsToDelete.length > 0 && !input.shouldStop?.()) {
                    await this.deps.qdrant.deleteByAliasIds(staleIdsToDelete)
                    stalePointsDeleted = staleIdsToDelete.length
                }
            }

            const done = reachedEnd && !input.shouldStop?.()
            if (done) {
                cursor = null
                await this.deps.storage.saveBackfillState({
                    backfillCursor: null,
                    backfillCompletedAt: new Date().toISOString(),
                })
            }

            const [postgresAliasCount, qdrantPointCount] = await Promise.all([
                this.deps.storage.countAllAliases(),
                this.deps.qdrant.countPoints(),
            ])

            return {
                done,
                cursor,
                pagesProcessed,
                aliasesScanned,
                aliasesUpserted,
                aliasesUnchanged,
                stalePointsScanned,
                stalePointsDeleted,
                postgresAliasCount,
                qdrantPointCount,
            }
        } catch (error) {
            this.captureError(
                error,
                'named-entities.qdrant-alias-sync.backfill',
                {
                    cursor,
                    pagesProcessed,
                    aliasesScanned,
                    aliasesUpserted,
                },
            )
            throw error
        }
    }

    async status(): Promise<NamedEntityAliasesSyncStatus> {
        const [
            pendingQueueCount,
            postgresAliasCount,
            qdrantPointCount,
            backfillState,
        ] = await Promise.all([
            this.deps.storage.countQueue(),
            this.deps.storage.countAllAliases(),
            this.deps.qdrant.countPoints(),
            this.deps.storage.getBackfillState(),
        ])

        return {
            collection: this.deps.qdrant.getCollectionName(),
            pendingQueueCount,
            postgresAliasCount,
            qdrantPointCount,
            backfillCursor: backfillState.backfillCursor,
            backfillCompletedAt: backfillState.backfillCompletedAt,
        }
    }

    private captureError(
        error: unknown,
        context: string,
        extras?: Record<string, string | number | boolean | null | undefined>,
    ): void {
        this.deps.captureBackendSentryException?.(error, {
            context,
            extras,
        })
    }
}
