import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { FunctionHandlerDeps } from '../../../../functions/types'
import { EMBED_MODEL } from '../../constants'
import type {
    EmbeddingProcessingIssue,
    PendingEmbedding,
    ResolvedEmbedding,
} from './types'
import { DEFAULT_IN_FILTER_BATCH_SIZE, fetchWithInFilter } from './in-filter'
import { getContentEmbeddingConcurrencyLimiter } from '../../logic/content-embedding-concurrency'

const DEFAULT_BATCH_SIZE = 12
const DEFAULT_CONCURRENCY = 3
const REF_REGEX = /\{\{ref-\d+\}\}/g
const FIXTURE_BUNDLE_EMBEDDING_MISS_PATTERN =
    /^\[fixture-bundle:[^\]]+\] Missing recorded embedding for input:/
const TEST_OPENROUTER_EMBEDDING_MISS_PATTERN = /^Unexpected embedding input:/
const DISABLE_CONTENT_EMBEDDINGS_ENV = 'DISABLE_CONTENT_EMBEDDINGS'
export const EMBEDDING_TEXT_LIMIT = 8000

export const cleanText = (text: string) => text.replace(REF_REGEX, '').trim()
let hasLoggedContentEmbeddingSkip = false

type EmbeddingStorageDeps = {
    storage: Pick<FunctionHandlerDeps['storage'], 'search' | 'searchQdrant'>
}

type EmbeddingGenerationDeps = EmbeddingStorageDeps &
    Pick<FunctionHandlerDeps, 'userId'> & {
        services: Pick<
            FunctionHandlerDeps['services'],
            'openRouter' | 'contentEmbeddingConcurrency' | 'logger'
        >
        aiBillingWorkflow: Pick<
            FunctionHandlerDeps['aiBillingWorkflow'],
            'getContentProcessingBillingContext'
        >
    }

type EmbeddingWriteDeps = EmbeddingStorageDeps & {
    services: Pick<FunctionHandlerDeps['services'], 'backendSentry'>
}

function requireQdrantSearchStorage(params: { deps: EmbeddingStorageDeps }) {
    const qdrant = params.deps.storage.searchQdrant
    if (!qdrant) {
        throw new Error('Qdrant is required for content embedding persistence')
    }
    return qdrant
}

type RuntimeGlobals = typeof globalThis & {
    process?: { env?: Record<string, string | undefined> }
    Deno?: { env?: { get?: (key: string) => string | undefined } }
}

function getRuntimeEnvValue(key: string): string | undefined {
    const runtime = globalThis as RuntimeGlobals

    return runtime.process?.env?.[key] ?? runtime.Deno?.env?.get?.(key)
}

export function areContentEmbeddingsDisabled(): boolean {
    const value = getRuntimeEnvValue(DISABLE_CONTENT_EMBEDDINGS_ENV)
        ?.trim()
        .toLowerCase()

    return value === 'true' || value === '1' || value === 'yes'
}

export function logContentEmbeddingsDisabledOnce({
    context,
    logger,
}: {
    context: string
    logger: LoggerServiceInterface
}): void {
    if (hasLoggedContentEmbeddingSkip) {
        return
    }

    hasLoggedContentEmbeddingSkip = true
    logger.warn(
        'Skipping content embedding generation because it is disabled',
        { context, setting: DISABLE_CONTENT_EMBEDDINGS_ENV },
    )
}

function shouldLogEmbeddingError(error: unknown): boolean {
    if (!(error instanceof Error)) {
        return true
    }

    return (
        !FIXTURE_BUNDLE_EMBEDDING_MISS_PATTERN.test(error.message) &&
        !TEST_OPENROUTER_EMBEDDING_MISS_PATTERN.test(error.message)
    )
}

function logEmbeddingError({
    errorLabel,
    error,
    logger,
}: {
    errorLabel: string
    error: unknown
    logger: LoggerServiceInterface
}): void {
    if (!shouldLogEmbeddingError(error)) {
        return
    }

    logger.error('Content embedding generation failed', {
        context: errorLabel,
        error,
    })
}

export function getEmbeddingErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

export function buildEmbeddingGenerationIssue(params: {
    errors: unknown[]
    itemCount: number
    embeddingUpdated: boolean
}): EmbeddingProcessingIssue | undefined {
    if (params.errors.length === 0) {
        return undefined
    }

    return {
        status: params.embeddingUpdated ? 'partial' : 'failed',
        stage: 'embedding_generation',
        message: getEmbeddingErrorMessage(params.errors[0]),
        needsBackfill: true,
        provider: 'openrouter',
        errorCount: params.errors.length,
        itemCount: params.itemCount,
    }
}

const chunkArray = <T>(items: T[], chunkSize: number): T[][] => {
    if (chunkSize <= 0) {
        return [items]
    }

    const chunks: T[][] = []
    for (let i = 0; i < items.length; i += chunkSize) {
        chunks.push(items.slice(i, i + chunkSize))
    }

    return chunks
}

async function generateEmbeddingsForBatch(params: {
    deps: EmbeddingGenerationDeps
    userId?: string | null
    batch: Array<
        PendingEmbedding & {
            entityId?: string
            sourceText: string
        }
    >
    errorLabel: string
    throwOnFailure?: boolean
    onEmbeddingError?: (error: unknown, searchChunkId?: string) => void
}): Promise<ResolvedEmbedding[]> {
    const settledResults = await Promise.allSettled(
        params.batch.map(async (item) => {
            const processingJobId =
                item.entityId ??
                item.sourceContentEntityId ??
                item.searchChunkId ??
                item.id
            if (!processingJobId) {
                throw new Error(
                    'Content embedding requires a stable processing job id',
                )
            }

            return {
                type: item.type,
                entityId: item.entityId,
                sourceContentEntityId: item.sourceContentEntityId,
                searchChunkId: item.searchChunkId,
                id: item.id,
                sourceText: item.sourceText,
                embedding:
                    await params.deps.services.openRouter.generateEmbedding(
                        item.text,
                        params.deps.aiBillingWorkflow.getContentProcessingBillingContext(
                            {
                                processingJobId,
                                userId: params.userId ?? params.deps.userId,
                            },
                        ),
                    ),
            }
        }),
    )

    const resolvedEmbeddings: ResolvedEmbedding[] = []
    for (let index = 0; index < settledResults.length; index += 1) {
        const result = settledResults[index]
        if (result.status === 'fulfilled') {
            resolvedEmbeddings.push(result.value)
            continue
        }

        logEmbeddingError({
            errorLabel: params.errorLabel,
            error: result.reason,
            logger: params.deps.services.logger,
        })
        params.onEmbeddingError?.(
            result.reason,
            params.batch[index]?.searchChunkId,
        )
        if (params.throwOnFailure) {
            throw result.reason
        }
    }

    return resolvedEmbeddings
}

export async function deleteEmbeddingsForEntity(params: {
    deps: FunctionHandlerDeps
    entityId: string
}): Promise<void> {
    const searchChunkIds =
        await params.deps.storage.search.getSearchChunkIdsForEntityIds([
            params.entityId,
        ])
    await requireQdrantSearchStorage(params).deleteDenseVectors(searchChunkIds)
    await params.deps.storage.search.clearSearchChunkEmbeddingsForEntityIds([
        params.entityId,
    ])
}

export async function deleteEmbeddingsForEntities(params: {
    deps: FunctionHandlerDeps
    entityIds: string[]
}): Promise<boolean> {
    const entityIds = [...new Set(params.entityIds)].filter(Boolean)
    if (entityIds.length === 0) {
        return false
    }

    await fetchWithInFilter({
        ids: entityIds,
        batchSize: DEFAULT_IN_FILTER_BATCH_SIZE,
        fetchByIds: async (batchIds) => {
            const searchChunkIds =
                await params.deps.storage.search.getSearchChunkIdsForEntityIds(
                    batchIds,
                )
            await requireQdrantSearchStorage(params).deleteDenseVectors(
                searchChunkIds,
            )
            await params.deps.storage.search.clearSearchChunkEmbeddingsForEntityIds(
                batchIds,
            )

            return [true]
        },
    })

    return true
}

export async function deleteEmbeddingsForSearchChunks(params: {
    deps: FunctionHandlerDeps
    searchChunkIds: string[]
}): Promise<boolean> {
    const searchChunkIds = [...new Set(params.searchChunkIds)].filter(Boolean)
    if (searchChunkIds.length === 0) {
        return false
    }

    await fetchWithInFilter({
        ids: searchChunkIds,
        batchSize: DEFAULT_IN_FILTER_BATCH_SIZE,
        fetchByIds: async (batchIds) => {
            await requireQdrantSearchStorage(params).deleteDenseVectors(
                batchIds,
            )
            await params.deps.storage.search.clearSearchChunkEmbeddingsForChunkIds(
                batchIds,
            )

            return [true]
        },
    })

    return true
}

async function updateSearchChunkEmbeddings(params: {
    deps: EmbeddingWriteDeps
    rows: Array<ResolvedEmbedding & { entityId: string; searchChunkId: string }>
    updatedAt: string
    mode?: 'pending' | 'missing'
    onChunkPersisted?: (searchChunkId: string) => void
}): Promise<boolean> {
    if (params.rows.length === 0) {
        return false
    }

    const qdrant = requireQdrantSearchStorage(params)
    const mode = params.mode ?? 'missing'

    await qdrant.updateDenseVectors(
        params.rows.map((row) => ({
            id: row.searchChunkId,
            dense: row.embedding,
        })),
    )

    let updated = false
    const errors: unknown[] = []
    for (const row of params.rows) {
        try {
            const written =
                mode === 'pending'
                    ? await params.deps.storage.search.updateSearchChunkEmbedding(
                          {
                              searchChunkId: row.searchChunkId,
                              modelVersion: EMBED_MODEL,
                              sourceText: row.sourceText ?? '',
                          },
                      )
                    : await params.deps.storage.search.writeMissingSearchChunkEmbedding(
                          {
                              searchChunkId: row.searchChunkId,
                              contentEntityId: row.entityId,
                              embedding: 'qdrant',
                              modelVersion: EMBED_MODEL,
                              updatedAt: params.updatedAt,
                              sourceText: row.sourceText,
                          },
                      )
            updated = written || updated
            params.onChunkPersisted?.(row.searchChunkId)
        } catch (error) {
            if (mode !== 'pending') {
                throw error
            }
            errors.push(error)
            params.deps.services.backendSentry.captureException(error, {
                context: 'content-embedding-chunk-persistence',
                extras: {
                    entityId: row.entityId,
                    searchChunkId: row.searchChunkId,
                },
            })
        }
    }

    if (errors.length > 0) {
        throw errors[0]
    }

    return updated
}

export async function generateEmbeddingsInBatches(params: {
    deps: EmbeddingGenerationDeps
    userId?: string | null
    items: Array<
        PendingEmbedding & {
            entityId?: string
        }
    >
    batchSize?: number
    concurrency?: number
    errorLabel: string
    throwOnFailure?: boolean
    onEmbeddingError?: (error: unknown, searchChunkId?: string) => void
}): Promise<ResolvedEmbedding[]> {
    if (areContentEmbeddingsDisabled()) {
        logContentEmbeddingsDisabledOnce({
            context: params.errorLabel,
            logger: params.deps.services.logger,
        })
        return []
    }

    const cleanedItems = params.items
        .map((item) => ({
            ...item,
            sourceText: item.text,
            text: cleanText(item.text).slice(0, EMBEDDING_TEXT_LIMIT),
        }))
        .filter((item) => item.text.length > 0)

    if (cleanedItems.length === 0) {
        return []
    }

    const uniqueItems = new Map<string, (typeof cleanedItems)[number]>()
    for (const item of cleanedItems) {
        if (!item.searchChunkId) {
            throw new Error(
                'Embedding generation requires a persisted search chunk ID',
            )
        }
        if (!uniqueItems.has(item.searchChunkId))
            uniqueItems.set(item.searchChunkId, item)
    }
    const missingIds = new Set(
        await fetchWithInFilter({
            ids: [...uniqueItems.keys()],
            batchSize: DEFAULT_IN_FILTER_BATCH_SIZE,
            fetchByIds: (ids) =>
                params.deps.storage.search.getSearchChunkIdsMissingEmbeddings(
                    ids,
                ),
        }),
    )

    const batches = chunkArray(
        [...uniqueItems.values()].filter((item) =>
            missingIds.has(item.searchChunkId!),
        ),
        params.batchSize ?? DEFAULT_BATCH_SIZE,
    )
    const limiter = getContentEmbeddingConcurrencyLimiter(
        params.deps.services.contentEmbeddingConcurrency,
    )
    const resolvedEmbeddings: ResolvedEmbedding[] = []

    for (
        let i = 0;
        i < batches.length;
        i += params.concurrency ?? DEFAULT_CONCURRENCY
    ) {
        const batchGroup = batches.slice(
            i,
            i + (params.concurrency ?? DEFAULT_CONCURRENCY),
        )
        const settledResults = await Promise.allSettled(
            batchGroup.map((batch) =>
                limiter.run(() =>
                    generateEmbeddingsForBatch({
                        deps: params.deps,
                        userId: params.userId,
                        batch,
                        errorLabel: params.errorLabel,
                        throwOnFailure: params.throwOnFailure,
                        onEmbeddingError: params.onEmbeddingError,
                    }),
                ),
            ),
        )

        for (const result of settledResults) {
            if (result.status === 'fulfilled') {
                resolvedEmbeddings.push(...result.value)
            } else {
                logEmbeddingError({
                    errorLabel: params.errorLabel,
                    error: result.reason,
                    logger: params.deps.services.logger,
                })
                params.onEmbeddingError?.(result.reason)
                if (params.throwOnFailure) {
                    throw result.reason
                }
            }
        }
    }

    return resolvedEmbeddings
}

export async function insertResolvedEmbeddings(params: {
    deps: EmbeddingWriteDeps
    entityId: string
    rows: ResolvedEmbedding[]
    mode?: 'pending' | 'missing'
    onChunkPersisted?: (searchChunkId: string) => void
}): Promise<boolean> {
    if (params.rows.length === 0) {
        return false
    }

    const now = new Date().toISOString()
    const rows = params.rows.map((row) => ({
        ...row,
        entityId: params.entityId,
    }))
    const chunkRows = rows.flatMap((row) =>
        row.searchChunkId ? [{ ...row, searchChunkId: row.searchChunkId }] : [],
    )

    return updateSearchChunkEmbeddings({
        deps: params.deps,
        rows: chunkRows,
        updatedAt: now,
        mode: params.mode,
        onChunkPersisted: params.onChunkPersisted,
    })
}

export async function insertResolvedEmbeddingsByEntity(params: {
    deps: FunctionHandlerDeps
    rows: Array<ResolvedEmbedding & { entityId: string }>
}): Promise<boolean> {
    if (params.rows.length === 0) {
        return false
    }

    const now = new Date().toISOString()
    const chunkRows = params.rows.flatMap((row) =>
        row.searchChunkId ? [{ ...row, searchChunkId: row.searchChunkId }] : [],
    )

    return updateSearchChunkEmbeddings({
        deps: params.deps,
        rows: chunkRows,
        updatedAt: now,
    })
}

export async function insertPendingEmbeddings(params: {
    deps: EmbeddingGenerationDeps &
        EmbeddingWriteDeps & {
            searchWorkflow: Pick<
                FunctionHandlerDeps['searchWorkflow'],
                'prepareSearchContentChunks'
            >
        }
    userId?: string | null
    entityId: string
    items: Array<
        PendingEmbedding & {
            entityId?: string
        }
    >
    batchSize?: number
    concurrency?: number
    errorLabel: string
    throwOnFailure?: boolean
    skipPrepare?: boolean
    onEmbeddingError?: (error: unknown, searchChunkId?: string) => void
}): Promise<boolean> {
    if (areContentEmbeddingsDisabled()) {
        logContentEmbeddingsDisabledOnce({
            context: params.errorLabel,
            logger: params.deps.services.logger,
        })
        return false
    }

    const chunkIds = params.items.flatMap((item) =>
        item.searchChunkId ? [item.searchChunkId] : [],
    )
    if (!params.skipPrepare && chunkIds.length > 0) {
        await params.deps.searchWorkflow.prepareSearchContentChunks({
            entityId: params.entityId,
            chunks: await params.deps.storage.search.getSearchChunks({
                contentEntityId: params.entityId,
                searchChunkIds: chunkIds,
            }),
        })
    }

    const rows = await generateEmbeddingsInBatches({
        deps: params.deps,
        userId: params.userId,
        items: params.items,
        batchSize: params.batchSize,
        concurrency: params.concurrency,
        errorLabel: params.errorLabel,
        throwOnFailure: params.throwOnFailure,
        onEmbeddingError: params.onEmbeddingError,
    })

    return insertResolvedEmbeddings({
        deps: params.deps,
        entityId: params.entityId,
        rows,
    })
}

export async function insertPendingEmbeddingsByEntity(params: {
    deps: FunctionHandlerDeps
    userId?: string | null
    items: Array<
        PendingEmbedding & {
            entityId: string
        }
    >
    batchSize?: number
    concurrency?: number
    errorLabel: string
    onEmbeddingError?: (error: unknown) => void
}): Promise<boolean> {
    if (areContentEmbeddingsDisabled()) {
        logContentEmbeddingsDisabledOnce({
            context: params.errorLabel,
            logger: params.deps.services.logger,
        })
        return false
    }

    for (const entityId of new Set(params.items.map((item) => item.entityId))) {
        const chunkIds = params.items.flatMap((item) =>
            item.entityId === entityId && item.searchChunkId
                ? [item.searchChunkId]
                : [],
        )
        if (chunkIds.length === 0) continue
        await params.deps.searchWorkflow.prepareSearchContentChunks({
            entityId,
            chunks: await params.deps.storage.search.getSearchChunks({
                contentEntityId: entityId,
                searchChunkIds: chunkIds,
            }),
        })
    }

    const rows = await generateEmbeddingsInBatches({
        deps: params.deps,
        userId: params.userId,
        items: params.items,
        batchSize: params.batchSize,
        concurrency: params.concurrency,
        errorLabel: params.errorLabel,
        onEmbeddingError: params.onEmbeddingError,
    })

    const ownedRows = rows.flatMap((row) =>
        row.entityId
            ? [
                  {
                      ...row,
                      entityId: row.entityId,
                  },
              ]
            : [],
    )

    return insertResolvedEmbeddingsByEntity({
        deps: params.deps,
        rows: ownedRows,
    })
}
