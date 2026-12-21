import type {
    IndexingContext,
    IndexingHandlerResult,
    PendingEmbedding,
} from './types'
import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from '@app/common/features/feature-flags'
import { triggerRegisteredFunctionBestEffort } from '../../../../functions/internal-invoke'
import {
    buildEmbeddingGenerationIssue,
    insertPendingEmbeddings,
} from './embeddings'
import { syncAndEmbedContentEntity } from '../../logic/content-entity-embedding-logic'
import {
    persistSelectorChunks,
    type PersistSelectorChunksResult,
    type SelectorChunkSpec,
} from './selector-chunks'
import { generateUUID } from '@app/common/utils/generate-uuid'

const DEFAULT_ASYNC_EMBEDDING_BATCH_SIZE = 25
const DEFAULT_PDF_EMBEDDING_MAX_ATTEMPTS = 5
const DEFAULT_NAMED_ENTITY_INDEXING_MAX_ATTEMPTS = 3

async function enqueuePdfEmbeddingJobs(params: {
    context: IndexingContext
    asyncBatchSize: number
    selectorBackedPendingEmbeddings: PendingEmbedding[]
}): Promise<void> {
    await params.context.deps.storage.search.deletePdfEmbeddingJobs(
        params.context.row.id,
    )

    if (params.selectorBackedPendingEmbeddings.length === 0) {
        return
    }

    const rows: Array<{
        entity_id: string
        user_id: string | null
        chunk_index_start: number
        batch_limit: number
        status: 'pending'
        attempts: number
        max_attempts: number
    }> = []

    for (
        let chunkIndexStart = 0;
        chunkIndexStart < params.selectorBackedPendingEmbeddings.length;
        chunkIndexStart += params.asyncBatchSize
    ) {
        rows.push({
            entity_id: params.context.row.id,
            user_id:
                params.context.processingUserId ??
                params.context.deps.userId ??
                params.context.effectiveUserId,
            chunk_index_start: chunkIndexStart,
            batch_limit: Math.min(
                params.asyncBatchSize,
                params.selectorBackedPendingEmbeddings.length - chunkIndexStart,
            ),
            status: 'pending',
            attempts: 0,
            max_attempts: DEFAULT_PDF_EMBEDDING_MAX_ATTEMPTS,
        })
    }

    const insertedJobs =
        await params.context.deps.storage.search.createPdfEmbeddingJobs(rows)

    for (const job of insertedJobs ?? []) {
        void triggerRegisteredFunctionBestEffort({
            deps: params.context.deps,
            functionName: 'process-pdf-embeddings',
            payload: { job_id: job.id },
            contextLabel: `indexing:process-pdf-embeddings:${job.id}`,
        })
    }
}

async function enqueueNamedEntityIndexingJob(params: {
    context: IndexingContext
}): Promise<void> {
    if (!params.context.effectiveUserId) {
        return
    }

    const isNamedEntityIndexingEnabled =
        await params.context.deps.searchRuntimeWorkflow.isFeatureEnabledForUser(
            {
                storage: {
                    user: params.context.deps.storage.user,
                },
            },
            params.context.effectiveUserId,
            NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
        )

    if (!isNamedEntityIndexingEnabled) {
        return
    }

    const indexingGenerationId = generateUUID()
    await params.context.deps.storage.search.enqueueNamedEntityIndexingJob({
        entityId: params.context.row.id,
        userId: params.context.effectiveUserId,
        indexingGenerationId,
        maxAttempts: DEFAULT_NAMED_ENTITY_INDEXING_MAX_ATTEMPTS,
    })
}

export async function runStandardIndexingHandler(
    context: IndexingContext,
    params: {
        pendingEmbeddings?: PendingEmbedding[]
        fallbackEmbedText?: string
        embeddingErrorLabel: string
        batchSize?: number
        concurrency?: number
        asyncEmbeddingsFunctionName?:
            | 'process-pdf-embeddings'
            | 'process-content-embeddings'
        asyncEmbeddingsBatchSize?: number
        selectorChunks?: SelectorChunkSpec[]
        afterSelectorChunksPersisted?: (params: {
            persistedSelectorChunks: PersistSelectorChunksResult
        }) => Promise<void>
    },
): Promise<IndexingHandlerResult> {
    let embeddingUpdated = false
    const effectivePendingEmbeddings =
        (params.pendingEmbeddings?.length ?? 0) > 0
            ? (params.pendingEmbeddings ?? [])
            : params.fallbackEmbedText
              ? [{ type: 'main' as const, text: params.fallbackEmbedText }]
              : []
    const explicitPendingSearchChunkIds = new Set(
        (params.pendingEmbeddings ?? [])
            .map((embedding) => embedding.searchChunkId)
            .filter((id): id is string => typeof id === 'string'),
    )

    let selectorBackedPendingEmbeddings = effectivePendingEmbeddings
    let persistedSelectorChunks: PersistSelectorChunksResult | null = null
    const shouldQueueContentEmbeddingJobs =
        params.asyncEmbeddingsFunctionName === 'process-content-embeddings' &&
        !context.skipEmbeddingsRequested &&
        context.supportsEmbeddings &&
        !context.skipEmbedding

    if (params.selectorChunks) {
        persistedSelectorChunks = await persistSelectorChunks({
            deps: context.deps,
            userId:
                context.processingUserId ??
                context.deps.userId ??
                context.effectiveUserId,
            parentContentEntityId: context.row.id,
            parentContentType: context.effectiveType,
            preserveStaleSelectorRows:
                context.preserveStaleSelectorRowsRequested,
            selectorChunks: params.selectorChunks,
            queueEmbeddingJobs: shouldQueueContentEmbeddingJobs
                ? {
                      batchSize:
                          params.asyncEmbeddingsBatchSize ??
                          DEFAULT_ASYNC_EMBEDDING_BATCH_SIZE,
                  }
                : undefined,
        })
        selectorBackedPendingEmbeddings =
            explicitPendingSearchChunkIds.size > 0
                ? persistedSelectorChunks.chunks.filter((chunk) =>
                      explicitPendingSearchChunkIds.has(chunk.searchChunkId),
                  )
                : persistedSelectorChunks.chunks

        await params.afterSelectorChunksPersisted?.({
            persistedSelectorChunks,
        })
        await enqueueNamedEntityIndexingJob({ context })
    }

    if (params.asyncEmbeddingsFunctionName) {
        if (params.asyncEmbeddingsFunctionName === 'process-pdf-embeddings') {
            const asyncBatchSize =
                params.asyncEmbeddingsBatchSize ??
                DEFAULT_ASYNC_EMBEDDING_BATCH_SIZE

            if (
                !context.skipEmbeddingsRequested &&
                context.supportsEmbeddings
            ) {
                await enqueuePdfEmbeddingJobs({
                    context,
                    asyncBatchSize,
                    selectorBackedPendingEmbeddings,
                })
            } else if (
                !context.skipEmbeddingsRequested &&
                !context.supportsEmbeddings
            ) {
                context.deps.services.logger.warn(
                    'Skipping async embeddings because OpenRouter embeddings are unavailable',
                    { entityId: context.row.id },
                )
            }

            return {
                ftsUpdated: false,
                embeddingUpdated: false,
            }
        }

        if (
            params.asyncEmbeddingsFunctionName === 'process-content-embeddings'
        ) {
            if (
                !context.skipEmbeddingsRequested &&
                !context.supportsEmbeddings
            ) {
                context.deps.services.logger.warn(
                    'Skipping embeddings because OpenRouter embeddings are unavailable',
                    { entityId: context.row.id },
                )
            }

            const { embeddingUpdated: entityEmbeddingUpdated } =
                await syncAndEmbedContentEntity({
                    deps: context.deps,
                    entityId: context.row.id,
                    billingUserId:
                        context.processingUserId ??
                        context.deps.userId ??
                        context.effectiveUserId,
                    embedPendingChunks: shouldQueueContentEmbeddingJobs,
                    deleteStaleWhenEmpty:
                        persistedSelectorChunks?.hadPriorIndexRows,
                    batchSize: params.batchSize,
                    concurrency: params.concurrency,
                    errorLabel: params.embeddingErrorLabel,
                })

            return {
                ftsUpdated: false,
                embeddingUpdated: entityEmbeddingUpdated,
            }
        }
    }

    if (persistedSelectorChunks != null) {
        await syncAndEmbedContentEntity({
            deps: context.deps,
            entityId: context.row.id,
            billingUserId:
                context.processingUserId ??
                context.deps.userId ??
                context.effectiveUserId,
            embedPendingChunks: false,
            deleteStaleWhenEmpty: persistedSelectorChunks.hadPriorIndexRows,
            errorLabel: params.embeddingErrorLabel,
        })
    }

    const skipEmbeddings = context.skipEmbedding
    const embeddingErrors: unknown[] = []

    if (!context.skipEmbeddingsRequested && context.supportsEmbeddings) {
        if (!skipEmbeddings && effectivePendingEmbeddings.length > 0) {
            embeddingUpdated = await insertPendingEmbeddings({
                deps: context.deps,
                userId:
                    context.processingUserId ??
                    context.deps.userId ??
                    context.effectiveUserId,
                entityId: context.row.id,
                items: selectorBackedPendingEmbeddings,
                batchSize: params.batchSize,
                concurrency: params.concurrency,
                errorLabel: params.embeddingErrorLabel,
                skipPrepare: persistedSelectorChunks != null,
                onEmbeddingError: (error) => embeddingErrors.push(error),
            })
        }
    } else if (
        !skipEmbeddings &&
        !context.skipEmbeddingsRequested &&
        !context.supportsEmbeddings
    ) {
        context.deps.services.logger.warn(
            'Skipping embeddings because OpenRouter embeddings are unavailable',
            { entityId: context.row.id },
        )
    }

    return {
        ftsUpdated: false,
        embeddingUpdated,
        embeddingIssue: buildEmbeddingGenerationIssue({
            errors: embeddingErrors,
            itemCount: selectorBackedPendingEmbeddings.length,
            embeddingUpdated,
        }),
    }
}
