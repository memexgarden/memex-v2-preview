import type { FunctionHandlerDeps } from '../../../functions/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { Json } from '@app/common/storage/database.types'
import {
    areContentEmbeddingsDisabled,
    generateEmbeddingsInBatches,
    insertPendingEmbeddings,
    insertResolvedEmbeddings,
    logContentEmbeddingsDisabledOnce,
} from '../indexing/shared/embeddings'
import type {
    ContentEmbeddingLogicDeps,
    ContentEmbeddingType,
    PendingEmbedding,
    ResolvedEmbedding,
} from '../indexing/shared/types'

type PdfEmbeddingRequest = Pick<FunctionHandlerDeps, 'userId'>

const DEFAULT_PDF_EMBEDDING_BATCH_SIZE = 25
const DEFAULT_RETRY_BASE_DELAY_MS = 30_000
const MAX_RETRY_DELAY_MS = 30 * 60 * 1000

export type ProcessPdfEmbeddingsInput = {
    entity_id?: string
    chunk_index_start?: number
    limit?: number
    job_id?: string
}

type ProcessPdfEmbeddingsOperationDeps = ContentEmbeddingLogicDeps &
    PdfEmbeddingRequest

type PdfEmbeddingJobRow = {
    id: string
    entity_id: string
    user_id: string | null
    chunk_index_start: number
    batch_limit: number
    status: string
    attempts: number
    max_attempts: number
}

type SearchChunkRow = {
    id: string
    chunk_type: string
    ordinal: number
    text: string
    metadata: Json | null
}

type PdfEmbeddingItem = PendingEmbedding & {
    chunkIndex: number
    searchChunkId: string
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

function getRecordString(
    record: Record<string, unknown>,
    key: string,
): string | null {
    const value = record[key]
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

function getImageDescriptionSource(item: PdfEmbeddingItem): string | null {
    return getRecordString(
        isObjectRecord(item.metadata) ? item.metadata : {},
        'image_description_source',
    )
}

function isImageBackedDescription(item: PdfEmbeddingItem): boolean {
    const source = getImageDescriptionSource(item)
    return (
        source === 'extracted_pdf_image' || source === 'referenced_image_asset'
    )
}

function getImageSelectorId(item: PdfEmbeddingItem): string | null {
    return (
        item.sourceContentEntityId?.trim() ??
        getRecordString(
            isObjectRecord(item.metadata) ? item.metadata : {},
            'anchor_selector_content_id',
        )
    )
}

function buildImageAssetCandidatePaths(params: {
    entityId: string
    assetId: string
    userId: string | null
}): string[] {
    return [
        `images/global/${params.assetId}`,
        `pdf-assets/${params.entityId}/images/${params.assetId}`,
        ...(params.userId ? [`images/${params.userId}/${params.assetId}`] : []),
        `images/content-images/${params.assetId}`,
    ]
}

async function fetchImageDataUrlForEmbedding(params: {
    deps: ContentEmbeddingLogicDeps
    entityId: string
    userId: string | null
    assetId: string
}): Promise<string> {
    const errors: string[] = []
    for (const path of buildImageAssetCandidatePaths(params)) {
        try {
            const image = await params.deps.downloadAnalysisImage(path)
            return `data:${image.mimeType};base64,${image.bytesBase64}`
        } catch (error) {
            errors.push(error instanceof Error ? error.message : String(error))
        }
    }

    throw new Error(
        `Failed to fetch image asset for embedding: ${params.assetId}${
            errors.length > 0 ? ` (${errors.join('; ')})` : ''
        }`,
    )
}

async function generateImageDescriptionEmbedding(params: {
    deps: ContentEmbeddingLogicDeps
    item: PdfEmbeddingItem
    entityId: string
    assetUserId: string | null
    billingUserId: string | null
}): Promise<ResolvedEmbedding> {
    const imageSelectorId = getImageSelectorId(params.item)
    if (!imageSelectorId) {
        throw new Error(
            `Missing image selector ID for image_description search chunk ${params.item.searchChunkId}`,
        )
    }

    const imageUrl = await fetchImageDataUrlForEmbedding({
        deps: params.deps,
        entityId: params.entityId,
        userId: params.assetUserId,
        assetId: imageSelectorId,
    })
    if (!params.deps.services.openRouter.generateImageEmbedding) {
        throw new Error('OpenRouter image embedding support is unavailable')
    }

    return {
        type: params.item.type,
        searchChunkId: params.item.searchChunkId,
        id: params.item.id,
        sourceText: params.item.text,
        embedding: await params.deps.services.openRouter.generateImageEmbedding(
            imageUrl,
            params.deps.aiBillingWorkflow.getContentProcessingBillingContext({
                processingJobId: params.entityId,
                userId: params.billingUserId,
            }),
        ),
    }
}

async function generateResolvedEmbeddingsForPdfJob(params: {
    deps: ProcessPdfEmbeddingsOperationDeps
    items: PdfEmbeddingItem[]
    entityId: string
    assetUserId: string | null
    billingUserId: string | null
}): Promise<ResolvedEmbedding[]> {
    const imageItems = params.items.filter(
        (item) =>
            item.type === 'imageDescription' && isImageBackedDescription(item),
    )
    const textItems = params.items.filter(
        (item) =>
            item.type !== 'imageDescription' || !isImageBackedDescription(item),
    )
    const textEmbeddings =
        textItems.length > 0
            ? await generateEmbeddingsInBatches({
                  deps: params.deps,
                  userId: params.billingUserId,
                  items: textItems,
                  errorLabel: 'PDF async embedding error:',
                  throwOnFailure: true,
              })
            : []
    const imageEmbeddings = await Promise.all(
        imageItems.map((item) =>
            generateImageDescriptionEmbedding({
                deps: params.deps,
                item,
                entityId: params.entityId,
                assetUserId: params.assetUserId,
                billingUserId: params.billingUserId,
            }),
        ),
    )

    return [...textEmbeddings, ...imageEmbeddings]
}

function calculateRetryDelayMs(nextAttempt: number): number {
    const exponent = Math.max(0, nextAttempt - 1)
    return Math.min(
        MAX_RETRY_DELAY_MS,
        DEFAULT_RETRY_BASE_DELAY_MS * 2 ** exponent,
    )
}

async function completeJob(params: {
    deps: ContentEmbeddingLogicDeps
    job: Pick<PdfEmbeddingJobRow, 'id'>
}): Promise<void> {
    await params.deps.storage.search.updatePdfEmbeddingJob({
        jobId: params.job.id,
        patch: {
            status: 'completed',
            finished_at: new Date().toISOString(),
            last_error: null,
            next_retry_at: null,
        },
    })
}

async function failOrRetryJob(params: {
    deps: ContentEmbeddingLogicDeps
    job: PdfEmbeddingJobRow
    errorMessage: string
}): Promise<void> {
    const nextAttempt = params.job.attempts + 1
    const shouldFailPermanently = nextAttempt >= params.job.max_attempts

    const retryAt = shouldFailPermanently
        ? null
        : new Date(
              Date.now() + calculateRetryDelayMs(nextAttempt),
          ).toISOString()

    await params.deps.storage.search.updatePdfEmbeddingJob({
        jobId: params.job.id,
        patch: {
            status: shouldFailPermanently ? 'failed' : 'pending',
            attempts: nextAttempt,
            last_error: params.errorMessage,
            next_retry_at: retryAt,
            finished_at: shouldFailPermanently
                ? new Date().toISOString()
                : null,
        },
    })
}

async function processPdfEmbeddings(
    input: ProcessPdfEmbeddingsInput,
    deps: ProcessPdfEmbeddingsOperationDeps,
): Promise<{
    success: boolean
    embeddingUpdated: boolean
    message?: string
}> {
    const requestedJobId = input.job_id?.trim()
    let job: PdfEmbeddingJobRow | null = null
    let entityId = input.entity_id?.trim()
    let chunkIndexStart = Math.max(0, input.chunk_index_start ?? 0)
    let limit = Math.max(1, input.limit ?? DEFAULT_PDF_EMBEDDING_BATCH_SIZE)

    if (requestedJobId) {
        const jobRow =
            await deps.storage.search.getPdfEmbeddingJob(requestedJobId)

        if (!jobRow) {
            return {
                success: true,
                embeddingUpdated: false,
                message: 'No-op: embedding job not found',
            }
        }

        if (
            jobRow.status === 'completed' ||
            jobRow.status === 'failed' ||
            jobRow.status === 'cancelled'
        ) {
            return {
                success: true,
                embeddingUpdated: false,
                message: `No-op: embedding job already finalized with status ${jobRow.status}`,
            }
        }

        if (jobRow.status !== 'running') {
            await deps.storage.search.updatePdfEmbeddingJob({
                jobId: jobRow.id,
                patch: {
                    status: 'running',
                    started_at: new Date().toISOString(),
                    finished_at: null,
                    last_error: null,
                    next_retry_at: null,
                },
            })
        }

        job = {
            id: jobRow.id,
            entity_id: jobRow.entity_id,
            user_id: jobRow.user_id,
            chunk_index_start: jobRow.chunk_index_start,
            batch_limit: jobRow.batch_limit,
            status: 'running',
            attempts: jobRow.attempts,
            max_attempts: jobRow.max_attempts,
        }
        entityId = jobRow.entity_id
        chunkIndexStart = Math.max(0, jobRow.chunk_index_start)
        limit = Math.max(1, jobRow.batch_limit)
    }

    if (!entityId) {
        return {
            success: true,
            embeddingUpdated: false,
            message: 'No entity_id provided',
        }
    }

    try {
        const entityRow =
            await deps.storage.search.getContentEntityIdentity(entityId)

        if (!entityRow || entityRow.type !== 'pdf') {
            throw new Error('No-op: entity is missing or not a PDF')
        }
        const entityUserId =
            typeof entityRow.user_id === 'string' ? entityRow.user_id : null
        const billingUserId = job?.user_id ?? deps.userId ?? entityUserId

        const searchChunkRows = await deps.storage.search.getSearchChunks({
            contentEntityId: entityId,
            onlyMissingEmbeddings: true,
            ordinalStart: chunkIndexStart,
            ordinalEnd: chunkIndexStart + limit,
        })

        if ((searchChunkRows ?? []).length === 0) {
            if (job) {
                await completeJob({
                    deps,
                    job,
                })
            }
            return {
                success: true,
                embeddingUpdated: false,
                message: 'No-op: no PDF chunks in requested batch',
            }
        }

        const items = ((searchChunkRows ?? []) as SearchChunkRow[])
            .map((chunk) => {
                const metadata = isObjectRecord(chunk.metadata)
                    ? chunk.metadata
                    : {}
                const chunkRole =
                    typeof metadata.chunk_role === 'string'
                        ? metadata.chunk_role
                        : chunk.chunk_type === 'transcript_chunk'
                          ? 'video_transcript'
                          : chunk.chunk_type === 'title'
                            ? 'title'
                            : chunk.chunk_type === 'summary'
                              ? 'summary'
                              : chunk.chunk_type === 'image_description'
                                ? 'imageDescription'
                                : 'chunk'

                return {
                    type: chunkRole as ContentEmbeddingType,
                    text: chunk.text,
                    metadata,
                    sourceContentEntityId:
                        getRecordString(
                            metadata,
                            'anchor_selector_content_id',
                        ) ?? undefined,
                    chunkIndex: chunk.ordinal,
                    searchChunkId: chunk.id,
                }
            })
            .filter((chunk) => chunk.text.trim().length > 0)
            .filter(
                (chunk) =>
                    chunk.chunkIndex >= chunkIndexStart &&
                    chunk.chunkIndex < chunkIndexStart + limit,
            )
            .sort((a, b) => a.chunkIndex - b.chunkIndex)

        if (items.length === 0) {
            if (job) {
                await completeJob({
                    deps,
                    job,
                })
            }
            return {
                success: true,
                embeddingUpdated: false,
                message: 'No-op: no PDF chunks in requested batch',
            }
        }

        if (areContentEmbeddingsDisabled()) {
            logContentEmbeddingsDisabledOnce({
                context: 'process-pdf-embeddings',
                logger: deps.services.logger,
            })
            if (job) {
                await completeJob({
                    deps,
                    job,
                })
            }
            return {
                success: true,
                embeddingUpdated: false,
                message: 'No-op: content embeddings are disabled',
            }
        }

        const hasImageDescriptionItems = items.some(
            (item) => item.type === 'imageDescription',
        )
        if (hasImageDescriptionItems) {
            await deps.searchWorkflow.prepareSearchContentChunks({
                entityId,
                chunks: searchChunkRows,
            })
        }
        const embeddingUpdated = hasImageDescriptionItems
            ? await insertResolvedEmbeddings({
                  deps,
                  entityId,
                  rows: await generateResolvedEmbeddingsForPdfJob({
                      deps,
                      items,
                      entityId,
                      assetUserId: entityUserId,
                      billingUserId,
                  }),
              })
            : await insertPendingEmbeddings({
                  deps,
                  userId: billingUserId,
                  entityId,
                  items,
                  errorLabel: 'PDF async embedding error:',
                  throwOnFailure: true,
              })

        if (job) {
            await completeJob({
                deps,
                job,
            })
        }

        return {
            success: true,
            embeddingUpdated,
        }
    } catch (error) {
        if (!job) {
            throw error
        }

        const message = error instanceof Error ? error.message : String(error)
        await failOrRetryJob({
            deps,
            job,
            errorMessage: message,
        })

        return {
            success: false,
            embeddingUpdated: false,
            message,
        }
    }
}

export class ProcessPdfEmbeddingsLogic extends Logic<
    ContentEmbeddingLogicDeps,
    Record<string, never>
> {
    constructor(deps: ContentEmbeddingLogicDeps) {
        super({
            deps,
            initialState: {},
        })
    }

    execute(input: ProcessPdfEmbeddingsInput, request: PdfEmbeddingRequest) {
        return processPdfEmbeddings(input, { ...this.deps, ...request })
    }
}
