import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '~/features/core/logic/types'
import {
    areContentEmbeddingsDisabled,
    logContentEmbeddingsDisabledOnce,
} from '../indexing/shared/embeddings'
import { getContentEmbeddingConcurrency } from './content-embedding-concurrency'

export interface ContentIndexingStartupResumeResult {
    unfinishedRequestCount: number
    resumedRequestCount: number
    failedRequestCount: number
    pendingEmbeddingEntityCount: number
    embeddedEntityCount: number
    failedEmbeddingEntityCount: number
    embeddingsDisabled: boolean
}

async function runWithBoundedConcurrency<T>(params: {
    items: T[]
    concurrency: number
    isStopping?: () => boolean
    worker: (item: T) => Promise<void>
}): Promise<void> {
    if (params.items.length === 0) return
    let nextIndex = 0
    const workerCount = Math.min(params.concurrency, params.items.length)
    await Promise.all(
        Array.from({ length: workerCount }, async () => {
            while (nextIndex < params.items.length) {
                if (params.isStopping?.()) return
                const item = params.items[nextIndex]
                nextIndex += 1
                await params.worker(item)
            }
        }),
    )
}

interface ContentIndexingStartupResumeDeps extends BackendLogicProps<
    'search',
    'backendSentry' | 'contentEmbeddingConcurrency' | 'logger'
> {
    resumeRequest: (requestId: string) => Promise<boolean>
    embedPendingEntity: (entity: {
        entityId: string
        userId: string | null
    }) => Promise<unknown>
}

export class ContentIndexingStartupResumeLogic extends Logic<
    ContentIndexingStartupResumeDeps,
    Record<string, never>
> {
    constructor(deps: ContentIndexingStartupResumeDeps) {
        super({ deps, initialState: {} })
    }

    async resume(options: {
        isStopping?: () => boolean
        onWorkActivity?: () => void
    }): Promise<ContentIndexingStartupResumeResult> {
        const concurrency = getContentEmbeddingConcurrency(
            this.deps.services.contentEmbeddingConcurrency,
        )

        // Resume requests interrupted in the last day. The media and v1
        // migration workers resume their own requests.
        const unfinishedRequests =
            await this.deps.storage.search.listUnfinishedContentIndexingRequests(
                {
                    updatedSince: new Date(
                        Date.now() - 24 * 60 * 60 * 1000,
                    ).toISOString(),
                    excludedSource: 'media-transcription',
                    excludedSourcePattern: 'memex-v1-%',
                },
            )
        const handledEntityIds = new Set<string>()
        let resumedRequestCount = 0
        let failedRequestCount = 0

        await runWithBoundedConcurrency({
            items: unfinishedRequests,
            concurrency,
            isStopping: options.isStopping,
            worker: async (request) => {
                try {
                    const resumed = await this.deps.resumeRequest(request.id)
                    if (resumed) {
                        handledEntityIds.add(request.content_entity_id)
                        resumedRequestCount += 1
                        options.onWorkActivity?.()
                    }
                } catch (error) {
                    handledEntityIds.add(request.content_entity_id)
                    failedRequestCount += 1
                    this.deps.services.logger.error(
                        '[content-indexing-startup-resume] Failed to resume processing request',
                        { processingRequestId: request.id, error },
                    )
                    this.deps.services.backendSentry.captureException(error, {
                        context: 'content-indexing-startup-resume:request',
                        extras: {
                            processingRequestId: request.id,
                            entityId: request.content_entity_id,
                        },
                    })
                }
            },
        })

        if (areContentEmbeddingsDisabled()) {
            logContentEmbeddingsDisabledOnce({
                context: 'content-indexing-startup-resume',
                logger: this.deps.services.logger,
            })
            return {
                unfinishedRequestCount: unfinishedRequests.length,
                resumedRequestCount,
                failedRequestCount,
                pendingEmbeddingEntityCount: 0,
                embeddedEntityCount: 0,
                failedEmbeddingEntityCount: 0,
                embeddingsDisabled: true,
            }
        }

        if (options.isStopping?.()) {
            return {
                unfinishedRequestCount: unfinishedRequests.length,
                resumedRequestCount,
                failedRequestCount,
                pendingEmbeddingEntityCount: 0,
                embeddedEntityCount: 0,
                failedEmbeddingEntityCount: 0,
                embeddingsDisabled: false,
            }
        }

        const pendingEntities =
            await this.deps.storage.search.listEntitiesWithPendingSearchChunkEmbeddings()
        if (pendingEntities.length === 0) {
            return {
                unfinishedRequestCount: unfinishedRequests.length,
                resumedRequestCount,
                failedRequestCount,
                pendingEmbeddingEntityCount: 0,
                embeddedEntityCount: 0,
                failedEmbeddingEntityCount: 0,
                embeddingsDisabled: false,
            }
        }
        const runningEntityIds =
            await this.deps.storage.search.listRunningContentIndexingEntityIds(
                pendingEntities.map((entry) => entry.entityId),
            )
        const orphanPendingEntities = pendingEntities.filter(
            (entry) =>
                !handledEntityIds.has(entry.entityId) &&
                !runningEntityIds.has(entry.entityId),
        )
        let embeddedEntityCount = 0
        let failedEmbeddingEntityCount = 0

        await runWithBoundedConcurrency({
            items: orphanPendingEntities,
            concurrency,
            isStopping: options.isStopping,
            worker: async (entry) => {
                try {
                    await this.deps.embedPendingEntity({
                        entityId: entry.entityId,
                        userId: entry.userId,
                    })
                    embeddedEntityCount += 1
                    options.onWorkActivity?.()
                } catch (error) {
                    failedEmbeddingEntityCount += 1
                    this.deps.services.logger.error(
                        '[content-indexing-startup-resume] Failed to embed pending chunks',
                        { entityId: entry.entityId, error },
                    )
                    this.deps.services.backendSentry.captureException(error, {
                        context:
                            'content-indexing-startup-resume:pending-chunks',
                        extras: {
                            entityId: entry.entityId,
                        },
                    })
                }
            },
        })

        return {
            unfinishedRequestCount: unfinishedRequests.length,
            resumedRequestCount,
            failedRequestCount,
            pendingEmbeddingEntityCount: orphanPendingEntities.length,
            embeddedEntityCount,
            failedEmbeddingEntityCount,
            embeddingsDisabled: false,
        }
    }
}
