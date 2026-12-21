import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../core/logic/types'
import { normalizeContentEntityOriginDateFields } from '@app/common/features/page-interactions/utils/content-entity-origin-date'
import type {
    SaveContentInput,
    SaveContentOutput,
    PdfSourceStorageReference,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type {
    OpenRouterMessage,
    OpenRouterServiceInterface,
} from '~/features/open-router/types'
import type {
    PdfIngestionInitializeInput,
    PdfIngestionInitializeOutput,
} from '../services'
import type { PdfIngestionServiceInterface } from '../services/pdf-ingestion-service'
import type { SafeOutboundRequestServiceInterface } from '../../../services/safe-outbound-request-service'
import type { PdfIngestionStorageInterface } from '../storage'
import type {
    PdfMetadata,
    PdfLlmUsage,
    PdfRasterImage,
    PdfRenderedCover,
    PdfRenderedDocument,
    PdfRenderingSession,
    PdfDocumentRendererServiceInterface,
    PdfOpenedJobDocument,
    PdfIngestionJobRow,
    PdfClaimedPageRow,
    PdfFailedPageUpdate,
    PdfPageLane,
    PdfPageOutcomes,
    PdfJobDocumentRow,
    PdfPageJobRow,
    PdfIngestionStageResult,
    PdfPageBatchResult,
    PdfIngestionRunnerConfig,
    PdfIngestionRunPayload,
    PdfIngestionRunResult,
    PdfIngestionRunner,
} from '../types'
import {
    emptyPdfLlmUsage,
    createPdfOpenRouterChatModelConfig,
    mapPdfContentIdDeterministicForWorker,
    mapUserLibraryIdDeterministicForWorker,
    getErrorMessage,
    getPageJobErrorMessage,
    normalizeError,
    throwIfDatabaseError,
    toBase64,
    buildPdfImagePositionMetadata,
    buildPdfImageStorageObjectPath,
    buildPdfImageSelectorPayload,
    extractPageMarkdown,
    normalizeOpenRouterMessageContent,
    normalizeMetadataString,
    normalizeAuthors,
    normalizePublicationDate,
    extractPdfFileMetadataPatch,
    getPdfIngestionJobOptions,
    getPdfIngestionJobSourceUrl,
    getCanonicalPdfSourceStoragePath,
    hasPdfMagicBytes,
    hashPdfBytes,
    isUniqueConstraintError,
    mergeSourceUrls,
    contentEntityRowToPdfEntity,
    stripContentEntityColumns,
    resolveInitializeSourceUrl,
    getSourceUrlsForInitialize,
    parsePdfMetadataExtractionResponse,
    chooseBestPdfTitle,
    getPdfMetadataRequiredPageCount,
    hasCompletedPdfMetadataExtraction,
    calculatePageRetryDelayMs,
    buildPdfPageProcessingPlan,
    addPdfUsage,
    addUsageToMap,
    normalizeClaimedPageRow,
    DEFAULT_PDF_VISION_MODEL,
    DEFAULT_PDF_VISION_PROMPT,
    PDF_RENDER_DPI,
    DEFAULT_PDF_SOURCE_STORAGE_BUCKET,
    LEGACY_PDF_SOURCE_STORAGE_BUCKET,
    DEFAULT_PDF_PAGE_ASSET_STORAGE_BUCKET,
    DEFAULT_PDF_COVER_STORAGE_BUCKET,
    PDF_PAGE_LANE_ACTIVE_LIMIT,
    DEFAULT_PAGE_JOB_MAX_ATTEMPTS,
    PDF_METADATA_EXTRACTION_PAGE_LIMIT,
    PDF_METADATA_EXTRACTION_MAX_CHARS,
    PDF_GENERATED_ABSTRACT_TARGET_WORDS,
    getGlobalImageAssetPath,
    normalizePdfPublishedAt,
    pdfMetadataObject,
} from '../utils'

export {
    buildPdfImageIdentity,
    buildPdfImagePositionMetadata,
    buildPdfImageSelectorContentId,
    buildPdfImageStorageObjectPath,
    buildPdfCoverTopCrop,
    detectPdfCoverContentTopOffset,
    buildPdfImageSelectorPayload,
    parsePdfMetadataExtractionResponse,
    splitEvenly,
    buildPdfPageProcessingPlan,
    getCanonicalPdfContentEntityIdFromSourcePath,
} from '../utils'

const DEFAULT_FETCH_TIMEOUT_MS = 30_000
const PDF_SOURCE_MAX_BYTES = 150 * 1024 * 1024

import type {
    PdfAutoTagContentDispatch,
    PdfIndexContentDispatch,
    PdfOpenRouterChat,
    PdfSaveContentEntity,
} from './pdf-ingestion-logic-types'

export type {
    PdfAutoTagContentDispatch,
    PdfIndexContentDispatch,
    PdfOpenRouterChat,
    PdfSaveContentEntity,
}
export type PdfIngestionLogicDeps = BackendLogicProps<
    never,
    'logger' | 'openRouter'
> & {
    storage: { pdfIngestion: PdfIngestionStorageInterface }
    services: {
        pdfIngestion: PdfIngestionServiceInterface
        pdfDocumentRenderer: PdfDocumentRendererServiceInterface
        safeOutboundRequests: Pick<
            SafeOutboundRequestServiceInterface,
            'fetchBytes'
        >
    }
    sourceFetchTimeoutMs?: number
    saveContentEntityDeps: FunctionHandlerDeps
    saveContentEntityFn: PdfSaveContentEntity
    sourceStorageBucket?: string
    openRouterHeaders?: Record<string, string>
}
type PdfStageDependencies = {
    triggerIndexContent?: PdfIndexContentDispatch
    triggerAutoTagContent?: PdfAutoTagContentDispatch
}
type PdfSavedCover = {
    storageBucket: string
    storagePath: string
    width: number
    height: number
    crop: PdfRenderedCover['crop']
}
export type PdfUploadCoverOptions = PdfStageDependencies & {
    contentEntityId: string
    renderedCover: PdfRenderedCover
    patchMetadata?: boolean
}
export type PdfSaveCoverOptions = PdfStageDependencies & {
    contentEntityId: string
    renderCoverImage: () => PdfRenderedCover | Promise<PdfRenderedCover>
    patchMetadata?: boolean
}
export type PdfSaveRenderedCoverOptions = PdfUploadCoverOptions & {
    jobId?: string
    uploadCoverImage?: (input: PdfUploadCoverOptions) => Promise<PdfSavedCover>
}
export type PdfSinglePageOptions = PdfStageDependencies & {
    renderer: PdfRenderedDocument
    model: string
    basePrompt: string
    reasoning?: boolean
    includeExtractedImages: boolean
    contentEntityId: string
    pageNumber: number
    jobId?: string
    saveRenderedCoverImageBestEffort?: (
        input: PdfSaveRenderedCoverOptions,
    ) => Promise<PdfSavedCover | null>
}
export type PdfOpenJobOptions = PdfStageDependencies & {
    jobRow: PdfJobDocumentRow
    rendererSession?: PdfRenderingSession
}
export type PdfInitializeJobOptions = PdfStageDependencies & {
    jobId: string
    pageJobMaxAttempts: number
    openJobDocument?: (
        input: PdfOpenJobOptions,
    ) => Promise<PdfOpenedJobDocument>
    ownsJobDocument?: boolean
    finalizeJob?: (
        input: PdfFinalizeJobOptions,
    ) => Promise<PdfIngestionStageResult>
}
export type PdfPageBatchOptions = PdfStageDependencies & {
    pageStaleInterval: string
    pageJobMaxAttempts: number
    pageClaimBatchSize: number
    ingestionJobId?: string | null
    processSinglePage?: (input: PdfSinglePageOptions) => Promise<PdfLlmUsage>
    openJobDocument?: (
        input: PdfOpenJobOptions,
    ) => Promise<PdfOpenedJobDocument>
    finalizeJob?: (
        input: PdfFinalizeJobOptions,
    ) => Promise<PdfIngestionStageResult>
}
export type PdfFinalizeJobOptions = PdfStageDependencies & {
    jobId: string
    usageDelta?: PdfLlmUsage
}
export type PdfLaneOptions = {
    lane: PdfPageLane
    claimPageJobs(input: {
        lane: PdfPageLane
        limit: number
    }): Promise<PdfClaimedPageRow[]>
    processPageJob(row: PdfClaimedPageRow): Promise<PdfLlmUsage>
    applyPageOutcomes(input: PdfPageOutcomes): Promise<void>
    pageJobMaxAttempts: number
}
type PdfLoadedSource =
    | {
          sourceKind: 'storage'
          sourceStorage: PdfSourceStorageReference
          sourceBytes: Uint8Array
          sourceUrl?: undefined
      }
    | { sourceKind: 'url'; sourceUrl: string; sourceBytes: Uint8Array }

export class PdfInsufficientCreditsError extends Error {
    errorCode = 'SAVE_CONTENT_INSUFFICIENT_CREDITS'
    constructor() {
        super('Not enough credits to save this PDF')
        this.name = 'PdfInsufficientCreditsError'
    }
}

export class PdfIngestionLogic extends Logic<
    PdfIngestionLogicDeps,
    Record<string, never>
> {
    constructor(deps: PdfIngestionLogicDeps) {
        super({ deps, initialState: {} })
    }
    createRunner(config: PdfIngestionRunnerConfig): PdfIngestionRunner {
        return this.createPdfIngestionRunner({ config })
    }
    initializeSource(
        payload: PdfIngestionInitializeInput,
    ): Promise<PdfIngestionInitializeOutput> {
        return this.initializePdfSource({ payload })
    }

    getPdfSourceStorageBucket() {
        return (
            this.deps.sourceStorageBucket?.trim() ||
            DEFAULT_PDF_SOURCE_STORAGE_BUCKET
        )
    }

    async triggerIndexContentBestEffort({
        contentEntityId,
    }: {
        contentEntityId: string
    }) {
        await this.deps.services.pdfIngestion.dispatchIndexContent(
            contentEntityId,
        )
    }

    async triggerAutoTagContentBestEffort({
        contentEntityId,
        userId,
        processingRequestId,
    }: {
        contentEntityId: string
        userId?: string | undefined
        processingRequestId?: string | undefined
    }) {
        const normalizedUserId = userId?.trim()
        if (!normalizedUserId) {
            this.deps.services.logger.warn(
                '[pdf-ingestion-runner] Skipping auto-tag-content dispatch because user ID is missing',
                { contentEntityId },
            )
            return
        }
        await this.deps.services.pdfIngestion.dispatchAutoTagContent({
            contentEntityId,
            userId: normalizedUserId,
            processingRequestId,
        })
    }

    async uploadPdfCoverImage({
        contentEntityId,
        renderedCover,
        patchMetadata = true,
    }: PdfUploadCoverOptions): Promise<PdfSavedCover> {
        const storagePath = getGlobalImageAssetPath(contentEntityId)
        await this.deps.storage.pdfIngestion.uploadObject({
            bucket: DEFAULT_PDF_COVER_STORAGE_BUCKET,
            path: storagePath,
            bytes: renderedCover.png,
            contentType: 'image/png',
            context: 'Failed to upload PDF cover image',
        })

        if (patchMetadata) {
            await this.patchContentEntityMetadata({
                contentEntityId,
                metadataPatch: {
                    image_url: getGlobalImageAssetPath(contentEntityId),
                },
            })
        }

        return {
            storageBucket: DEFAULT_PDF_COVER_STORAGE_BUCKET,
            storagePath,
            width: renderedCover.width,
            height: renderedCover.height,
            crop: renderedCover.crop,
        }
    }

    async savePdfCoverImage({
        contentEntityId,
        renderCoverImage,
        patchMetadata = true,
    }: PdfSaveCoverOptions): Promise<PdfSavedCover> {
        const renderedCover = await renderCoverImage()
        return this.uploadPdfCoverImage({
            contentEntityId,
            renderedCover,
            patchMetadata,
        })
    }

    async savePdfCoverImageBestEffort({
        contentEntityId,
        renderCoverImage,
        jobId,
        saveCoverImage = this.savePdfCoverImage.bind(this),
        patchMetadata = true,
    }: PdfSaveCoverOptions & {
        jobId?: string
        saveCoverImage?: (input: PdfSaveCoverOptions) => Promise<PdfSavedCover>
    }): Promise<PdfSavedCover | null> {
        try {
            return await saveCoverImage({
                contentEntityId,
                renderCoverImage,
                patchMetadata,
            })
        } catch (error) {
            this.deps.services.logger.warn(
                '[pdf-ingestion-runner] PDF cover image generation failed',
                { jobId, contentEntityId, error },
            )
            return null
        }
    }

    async saveRenderedPdfCoverImageBestEffort({
        contentEntityId,
        renderedCover,
        jobId,
        uploadCoverImage = this.uploadPdfCoverImage.bind(this),
    }: PdfSaveRenderedCoverOptions): Promise<PdfSavedCover | null> {
        try {
            return await uploadCoverImage({
                contentEntityId,
                renderedCover,
            })
        } catch (error) {
            this.deps.services.logger.warn(
                '[pdf-ingestion-runner] PDF cover image upload failed',
                { jobId, contentEntityId, error },
            )
            return null
        }
    }

    async saveExtractedPdfImageSelector({
        pdfContentEntityId,
        pageNumber,
        imageIndex,
        image,
        imagePng,
        position,
    }: {
        pdfContentEntityId: string
        pageNumber: number
        imageIndex: number
        image: PdfRasterImage
        imagePng: Uint8Array
        position: PdfMetadata
    }) {
        const storage = this.deps.storage.pdfIngestion
        const payload = buildPdfImageSelectorPayload({
            pdfContentEntityId,
            pageNumber,
            imageIndex,
            image,
            imagePng,
            position,
        })
        const storageBucket = DEFAULT_PDF_PAGE_ASSET_STORAGE_BUCKET
        const globalImageStorageBucket = DEFAULT_PDF_COVER_STORAGE_BUCKET
        const globalImageStoragePath = getGlobalImageAssetPath(payload.data.id)
        const storagePath = buildPdfImageStorageObjectPath({
            pdfContentEntityId,
            imageSelectorContentEntityId: payload.data.id,
        })

        await storage.uploadObject({
            bucket: globalImageStorageBucket,
            path: globalImageStoragePath,
            bytes: imagePng,
            contentType: 'image/png',
            context:
                'Failed to upload extracted PDF image selector to global image storage',
        })
        await storage.uploadObject({
            bucket: storageBucket,
            path: storagePath,
            bytes: imagePng,
            contentType: 'image/png',
            context: 'Failed to upload extracted PDF image selector',
        })

        await this.deps.saveContentEntityFn(
            payload,
            this.deps.saveContentEntityDeps,
        )

        return {
            id: payload.data.id,
            selectorContentEntityId: payload.data.id,
            storagePath: globalImageStoragePath,
            legacyStoragePath: storagePath,
            dataUrl: `data:image/png;base64,${toBase64(imagePng)}`,
        }
    }

    async openRouterChat({
        model,
        messages,
        processingJobId,
        reasoning = false,
    }: {
        model: string
        messages: OpenRouterMessage[]
        processingJobId: string
        reasoning?: boolean
    }) {
        const normalizedProcessingJobId = String(processingJobId ?? '').trim()
        if (!normalizedProcessingJobId) {
            throw new Error('PDF OpenRouter calls require a processing job ID')
        }

        const response = await this.deps.services.openRouter.chat({
            model: createPdfOpenRouterChatModelConfig(model),
            messages,
            reasoning,
            billingContext: {
                billingScope: 'content_entity_processing',
                processingJobId: normalizedProcessingJobId,
            },
            headers: this.deps.openRouterHeaders,
        })

        return {
            content: normalizeOpenRouterMessageContent(response.content),
            usage: {
                prompt_tokens: response.usage?.prompt_tokens ?? 0,
                completion_tokens: response.usage?.completion_tokens ?? 0,
                total_tokens: response.usage?.total_tokens ?? 0,
            },
        }
    }

    async loadContentEntityMetadata({
        contentEntityId,
    }: {
        contentEntityId: string
    }) {
        return this.deps.storage.pdfIngestion.getContentEntityMetadata(
            contentEntityId,
        )
    }

    async patchContentEntityMetadata({
        contentEntityId,
        metadataPatch,
    }: {
        contentEntityId: string
        metadataPatch: PdfMetadata
    }) {
        const existingMetadata = await this.loadContentEntityMetadata({
            contentEntityId,
        })
        const { status: lifecycleStatus, ...metadataFields } = metadataPatch
        const { status: _legacyStatus, ...storedMetadata } =
            existingMetadata ?? {}
        const update = {
            ...(Object.keys(metadataFields).length > 0
                ? {
                      metadata: pdfMetadataObject(
                          normalizeContentEntityOriginDateFields({
                              ...storedMetadata,
                              ...metadataFields,
                          }),
                      ),
                  }
                : {}),
            ...(typeof lifecycleStatus === 'string'
                ? { lifecycle_status: lifecycleStatus }
                : {}),
        }

        if (Object.keys(update).length > 0) {
            const { error } =
                await this.deps.storage.pdfIngestion.updateContentEntity(
                    contentEntityId,
                    update,
                    'Failed to patch content entity metadata',
                )
            if (error) throw error
        }
    }

    async uploadPdfSourceBytes({
        userId,
        sourceStoragePath,
        bytes,
    }: {
        userId: string
        sourceStoragePath: string
        bytes: Uint8Array
    }) {
        await this.deps.storage.pdfIngestion.uploadObject({
            bucket: this.getPdfSourceStorageBucket(),
            path: sourceStoragePath,
            ownerUserId: userId,
            bytes,
            contentType: 'application/pdf',
            context: 'Failed to upload source PDF',
        })
    }

    async downloadPdfSourceStorageBytes({
        bucket,
        storagePath,
    }: {
        bucket?: string
        storagePath: string
    }) {
        const sourceBucket = bucket || this.getPdfSourceStorageBucket()
        const { data, error } =
            await this.deps.storage.pdfIngestion.downloadObject({
                bucket: sourceBucket,
                path: storagePath,
            })
        throwIfDatabaseError(error, 'Failed to download source PDF')
        if (!data) throw new Error('Source PDF download returned no data')

        const sourceBytes = new Uint8Array(await data.arrayBuffer())
        if (sourceBytes.byteLength === 0) {
            throw new Error('Downloaded PDF source bytes are empty')
        }
        if (!hasPdfMagicBytes(sourceBytes)) {
            throw new Error('Downloaded PDF source is not a PDF')
        }

        return sourceBytes
    }

    async removePdfSourceObjectBestEffort({
        bucket,
        storagePath,
        context,
    }: {
        bucket?: string
        storagePath: string
        context: string
    }) {
        if (!storagePath) {
            return
        }

        const error = await this.deps.storage.pdfIngestion.removeObjects({
            bucket: bucket || this.getPdfSourceStorageBucket(),
            paths: [storagePath],
        })
        if (error) {
            this.deps.services.logger.warn(
                '[pdf-ingestion-runner] Failed to remove PDF source object',
                { context, storagePath, error },
            )
        }
    }

    async canonicalizePdfSourceObjectBestEffort({
        userId,
        fromPath,
        toPath,
        bytes,
        jobId,
        bucket,
    }: {
        userId: string
        fromPath: string
        toPath: string
        bytes: Uint8Array
        jobId?: string
        bucket?: string
    }) {
        const storage = this.deps.storage.pdfIngestion
        if (!fromPath || !toPath || fromPath === toPath) {
            return toPath
        }

        const sourceBucket = bucket || this.getPdfSourceStorageBucket()
        const moveError = await storage.moveObject({
            bucket: sourceBucket,
            fromPath,
            toPath,
        })
        if (!moveError) {
            return toPath
        }

        // The gateway accounts for a pending upload and its final copy as
        // one file and removes the pending object when the transfer succeeds.
        const pendingSourcePath = fromPath.startsWith('pending/')
            ? fromPath
            : undefined
        let uploadError = null
        try {
            await storage.uploadObject({
                bucket: sourceBucket,
                path: toPath,
                ownerUserId: userId,
                pendingSourcePath,
                bytes,
                contentType: 'application/pdf',
                context: 'Failed to canonicalize PDF source',
            })
        } catch (error) {
            uploadError = error
        }
        if (!uploadError) {
            if (pendingSourcePath) return toPath
            const removeError = await storage.removeObjects({
                bucket: sourceBucket,
                paths: [fromPath],
            })
            if (removeError) {
                this.deps.services.logger.warn(
                    '[pdf-ingestion-runner] Failed to remove provisional PDF source',
                    { jobId, storagePath: fromPath, error: removeError },
                )
            }
            return toPath
        }

        this.deps.services.logger.warn(
            '[pdf-ingestion-runner] Failed to canonicalize PDF source',
            { jobId, fromPath, toPath, moveError, uploadError },
        )
        return fromPath
    }

    async patchPdfSourceFingerprintBestEffort({
        contentEntityId,
        fingerprint,
        jobId,
    }: {
        contentEntityId: string
        fingerprint: string
        jobId?: string
    }) {
        if (!fingerprint) {
            return
        }

        try {
            const existingMetadata = await this.loadContentEntityMetadata({
                contentEntityId,
            })
            const metadata = {
                ...existingMetadata,
                canonical_fingerprint: fingerprint,
                pdf_source_fingerprint: fingerprint,
            }
            const { error: updateError } =
                await this.deps.storage.pdfIngestion.updateContentEntity(
                    contentEntityId,
                    {
                        external_id: fingerprint,
                        metadata,
                    },
                    'Failed to patch PDF source fingerprint',
                )

            if (isUniqueConstraintError(updateError)) {
                await this.patchContentEntityMetadata({
                    contentEntityId,
                    metadataPatch: {
                        canonical_fingerprint: fingerprint,
                        pdf_source_fingerprint: fingerprint,
                    },
                })
                this.deps.services.logger.warn(
                    '[pdf-ingestion-runner] PDF fingerprint external ID patch conflicted; only metadata was patched',
                    { jobId, contentEntityId },
                )
                return
            }

            throwIfDatabaseError(
                updateError,
                'Failed to patch PDF source fingerprint',
            )
        } catch (error) {
            this.deps.services.logger.warn(
                '[pdf-ingestion-runner] PDF fingerprint patch failed',
                { jobId, contentEntityId, error },
            )
        }
    }

    async findPdfContentEntityByFingerprint({
        finalContentEntityId,
        fingerprint,
    }: {
        finalContentEntityId: string
        fingerprint: string
    }) {
        const storage = this.deps.storage.pdfIngestion
        const idRow =
            await storage.findPdfContentEntityById(finalContentEntityId)
        if (idRow?.id) {
            return idRow
        }

        return storage.findPdfContentEntityByFingerprint(fingerprint)
    }

    async loadPdfContentEntityForInitialize({
        contentEntityId,
    }: {
        contentEntityId: string
    }) {
        const data =
            await this.deps.storage.pdfIngestion.findPdfContentEntityById(
                contentEntityId,
            )
        if (!data?.id) {
            throw new Error('Initialized PDF entity was not found')
        }

        return contentEntityRowToPdfEntity(data)
    }

    private async fetchPdfSourceBytes(sourceUrl: string) {
        const response =
            await this.deps.services.safeOutboundRequests.fetchBytes(
                sourceUrl,
                {
                    allowedProtocols: ['http:', 'https:'],
                    maxResponseBytes: PDF_SOURCE_MAX_BYTES,
                    timeoutMs:
                        this.deps.sourceFetchTimeoutMs ??
                        DEFAULT_FETCH_TIMEOUT_MS,
                },
            )
        if (response.status < 200 || response.status >= 300) {
            throw new Error(
                `PDF source fetch failed with status ${response.status}`,
            )
        }

        const sourceBytes = response.bytes
        if (sourceBytes.byteLength === 0) {
            throw new Error('PDF source fetch returned an empty body')
        }

        const contentType =
            response.headers.get('content-type')?.toLowerCase() ?? ''
        const looksLikePdf =
            contentType.split(';')[0]?.trim() === 'application/pdf' ||
            hasPdfMagicBytes(sourceBytes) ||
            sourceUrl.toLowerCase().split('?')[0]?.endsWith('.pdf') === true
        if (!looksLikePdf) {
            throw new Error('PDF source fetch did not return a PDF response')
        }
        return sourceBytes
    }

    async loadInitializePdfSourceBytes({
        payload,
    }: {
        payload: PdfIngestionInitializeInput
    }): Promise<PdfLoadedSource> {
        const sourceStorage = payload?.sourceStorage
        if (
            sourceStorage &&
            typeof sourceStorage.storagePath === 'string' &&
            sourceStorage.storagePath.trim().length > 0
        ) {
            return {
                sourceKind: 'storage',
                sourceStorage,
                sourceBytes: await this.downloadPdfSourceStorageBytes({
                    bucket: sourceStorage.bucket,
                    storagePath: sourceStorage.storagePath.trim(),
                }),
            }
        }

        const sourceUrl = resolveInitializeSourceUrl(payload)
        if (!sourceUrl) {
            throw new Error(
                'PDF initialization requires a storage source or HTTP(S) URL',
            )
        }

        return {
            sourceKind: 'url',
            sourceUrl,
            sourceBytes: await this.fetchPdfSourceBytes(sourceUrl),
        }
    }

    async insertCanonicalPdfContentEntity({
        contentEntityId,
        fingerprint,
        payload,
        pdfMetadataPatch,
        sourceUrl,
    }: {
        contentEntityId: string
        fingerprint: string
        payload: PdfIngestionInitializeInput
        pdfMetadataPatch: PdfMetadata
        sourceUrl?: string | null | undefined
    }) {
        const incomingMetadata = stripContentEntityColumns(payload?.metadata)
        const sourceUrls = getSourceUrlsForInitialize({ payload, sourceUrl })
        const metadata = {
            ...incomingMetadata,
            ...(pdfMetadataPatch ?? {}),
            ...(sourceUrls.length > 0 ? { source_urls: sourceUrls } : {}),
            canonical_fingerprint: fingerprint,
            pdf_source_fingerprint: fingerprint,
        }

        await this.deps.storage.pdfIngestion.insertContentEntity({
            id: contentEntityId,
            type: 'pdf',
            external_id: fingerprint,
            user_id: null,
            lifecycle_status: 'indexing-started',
            metadata,
        })
    }

    async createPdfIngestionJobForInitialize({
        contentEntityId,
        userId,
        sourceStoragePath,
        sourceUrl,
        sourceFileName,
        processingRequestId,
    }: {
        contentEntityId: string
        userId: string
        sourceStoragePath: string
        sourceUrl?: string | null | undefined
        sourceFileName: string
        processingRequestId?: string | undefined
    }) {
        const storage = this.deps.storage.pdfIngestion
        const existingJob =
            await storage.findActiveIngestionJob(contentEntityId)
        if (existingJob?.id) {
            return existingJob.id
        }

        const insertedJob = await storage.insertIngestionJob({
            content_entity_id: contentEntityId,
            user_id: userId,
            status: 'pending',
            model: DEFAULT_PDF_VISION_MODEL,
            transcription_prompt: DEFAULT_PDF_VISION_PROMPT,
            source_storage_path: sourceStoragePath,
            include_extracted_images: true,
            options: {
                source_url: sourceUrl ?? null,
                source_file_name: sourceFileName,
                canonical_content_entity_id: contentEntityId,
                processing_request_id: processingRequestId ?? null,
            },
        })
        if (!insertedJob?.id) {
            throw new Error('Failed to create PDF ingestion job')
        }
        return insertedJob.id
    }

    async initializePdfSource({
        triggerIndexContent = (input) =>
            this.triggerIndexContentBestEffort(input),
        triggerAutoTagContent = (input) =>
            this.triggerAutoTagContentBestEffort(input),
        payload,
        pageJobMaxAttempts = DEFAULT_PAGE_JOB_MAX_ATTEMPTS,
    }: {
        triggerIndexContent?: PdfIndexContentDispatch
        triggerAutoTagContent?: PdfAutoTagContentDispatch
        payload: PdfIngestionInitializeInput
        pageJobMaxAttempts?: number
    }): Promise<PdfIngestionInitializeOutput> {
        const userId =
            typeof payload?.userId === 'string' ? payload.userId.trim() : ''
        if (!userId) {
            throw new Error('PDF initialization requires a userId')
        }

        const loadedSource = await this.loadInitializePdfSourceBytes({
            payload,
        })
        const openedDocument = await this.openPdfSourceDocumentBytes({
            sourceBytes: loadedSource.sourceBytes,
        })
        try {
            const { sourceFingerprint, pdfMetadataPatch, sourceBytes } =
                openedDocument
            const contentEntityId = mapPdfContentIdDeterministicForWorker({
                fingerprint: sourceFingerprint,
            })
            const existingEntity = await this.findPdfContentEntityByFingerprint(
                {
                    finalContentEntityId: contentEntityId,
                    fingerprint: sourceFingerprint,
                },
            )

            if (existingEntity?.id) {
                const existingIsIndexed =
                    existingEntity.lifecycle_status === 'indexing-done'
                const existingActiveJob = existingIsIndexed
                    ? null
                    : await this.deps.storage.pdfIngestion.findActiveIngestionJob(
                          existingEntity.id,
                      )
                if (!existingIsIndexed && !existingActiveJob?.id) {
                    let sourceStoragePath = getCanonicalPdfSourceStoragePath({
                        contentEntityId: existingEntity.id,
                    })
                    const sourceFileName = `${existingEntity.id}.pdf`
                    if (loadedSource.sourceKind === 'storage') {
                        sourceStoragePath =
                            await this.canonicalizePdfSourceObjectBestEffort({
                                userId,
                                fromPath:
                                    loadedSource.sourceStorage.storagePath,
                                toPath: sourceStoragePath,
                                bytes: sourceBytes,
                                bucket: loadedSource.sourceStorage.bucket,
                                jobId: 'initialize',
                            })
                    } else {
                        await this.uploadPdfSourceBytes({
                            userId,
                            sourceStoragePath,
                            bytes: sourceBytes,
                        })
                    }
                    const jobId = await this.createPdfIngestionJobForInitialize(
                        {
                            contentEntityId: existingEntity.id,
                            userId,
                            sourceStoragePath,
                            sourceUrl: loadedSource.sourceUrl,
                            sourceFileName,
                            processingRequestId:
                                typeof payload?.processingRequestId === 'string'
                                    ? payload.processingRequestId
                                    : undefined,
                        },
                    )
                    const initialization = await this.initializePdfIngestionJob(
                        {
                            jobId,
                            pageJobMaxAttempts,
                            openJobDocument: async () => openedDocument,
                            ownsJobDocument: false,
                        },
                    )
                    if (!initialization.success) {
                        throw new Error(initialization.message)
                    }
                    const refreshedEntity =
                        await this.loadPdfContentEntityForInitialize({
                            contentEntityId: existingEntity.id,
                        })
                    return {
                        entity: refreshedEntity,
                        contentEntityId: existingEntity.id,
                        fingerprint: sourceFingerprint,
                        isNew: false,
                        jobId,
                        sourceStoragePath,
                    }
                }
                if (loadedSource.sourceKind === 'storage') {
                    await this.removePdfSourceObjectBestEffort({
                        bucket: loadedSource.sourceStorage.bucket,
                        storagePath: loadedSource.sourceStorage.storagePath,
                        context: 'existing-pdf-initialize',
                    })
                }
                return {
                    entity: contentEntityRowToPdfEntity(existingEntity),
                    contentEntityId: existingEntity.id,
                    fingerprint: sourceFingerprint,
                    isNew: false,
                }
            }

            const maxBillablePages = Number(payload?.maxBillablePages)
            if (
                payload?.maxBillablePages != null &&
                Number.isFinite(maxBillablePages) &&
                Number(pdfMetadataPatch?.page_count ?? 0) > maxBillablePages
            ) {
                if (loadedSource.sourceKind === 'storage') {
                    await this.removePdfSourceObjectBestEffort({
                        bucket: loadedSource.sourceStorage.bucket,
                        storagePath: loadedSource.sourceStorage.storagePath,
                        context: 'insufficient-credits-pdf-initialize',
                    })
                }
                throw new PdfInsufficientCreditsError()
            }

            let sourceStoragePath = getCanonicalPdfSourceStoragePath({
                contentEntityId,
            })
            const sourceFileName = `${contentEntityId}.pdf`
            if (loadedSource.sourceKind === 'storage') {
                sourceStoragePath =
                    await this.canonicalizePdfSourceObjectBestEffort({
                        userId,
                        fromPath: loadedSource.sourceStorage.storagePath,
                        toPath: sourceStoragePath,
                        bytes: sourceBytes,
                        bucket: loadedSource.sourceStorage.bucket,
                        jobId: 'initialize',
                    })
            } else {
                await this.uploadPdfSourceBytes({
                    userId,
                    sourceStoragePath,
                    bytes: sourceBytes,
                })
            }

            try {
                await this.insertCanonicalPdfContentEntity({
                    contentEntityId,
                    fingerprint: sourceFingerprint,
                    payload,
                    pdfMetadataPatch,
                    sourceUrl: loadedSource.sourceUrl,
                })
                await this.savePdfCoverImageBestEffort({
                    contentEntityId,
                    renderCoverImage: () =>
                        openedDocument.renderer.renderCover(),
                    jobId: 'initialize',
                    patchMetadata: false,
                })
            } catch (error) {
                if (!isUniqueConstraintError(error)) {
                    throw error
                }
                const racedEntity =
                    await this.findPdfContentEntityByFingerprint({
                        finalContentEntityId: contentEntityId,
                        fingerprint: sourceFingerprint,
                    })
                if (!racedEntity?.id) {
                    throw error
                }
                return {
                    entity: contentEntityRowToPdfEntity(racedEntity),
                    contentEntityId: racedEntity.id,
                    fingerprint: sourceFingerprint,
                    isNew: false,
                }
            }

            const jobId = await this.createPdfIngestionJobForInitialize({
                contentEntityId,
                userId,
                sourceStoragePath,
                sourceUrl: loadedSource.sourceUrl,
                sourceFileName,
                processingRequestId:
                    typeof payload?.processingRequestId === 'string'
                        ? payload.processingRequestId
                        : undefined,
            })
            const initialization = await this.initializePdfIngestionJob({
                jobId,
                pageJobMaxAttempts,
                openJobDocument: async () => openedDocument,
                ownsJobDocument: false,
            })
            if (!initialization.success) {
                throw new Error(initialization.message)
            }

            const entity = await this.loadPdfContentEntityForInitialize({
                contentEntityId,
            })

            return {
                entity,
                contentEntityId,
                fingerprint: sourceFingerprint,
                isNew: true,
                jobId,
                sourceStoragePath,
            }
        } finally {
            await openedDocument.renderer.destroy()
        }
    }

    async linkUserToFinalPdfEntity({
        userId,
        finalContentEntityId,
    }: {
        userId: string
        finalContentEntityId: string
    }) {
        const { saveContentEntityDeps } = this.deps
        const userLibraryId = mapUserLibraryIdDeterministicForWorker({
            userId,
            contentId: finalContentEntityId,
        })
        await this.deps.storage.pdfIngestion.linkUserContent({
            id: userLibraryId,
            user_id: userId,
            content_id: finalContentEntityId,
        })
        try {
            await saveContentEntityDeps.searchWorkflow.syncSearchContentUserIds(
                {
                    deps: saveContentEntityDeps,
                    contentId: finalContentEntityId,
                },
            )
        } catch (error) {
            saveContentEntityDeps.services.backendSentry.captureException(
                error,
                {
                    context: 'pdf-ingestion:link-user-to-final-pdf:qdrant-sync',
                    extras: {
                        userId,
                        contentId: finalContentEntityId,
                    },
                },
            )
            throw error
        }
    }

    async resolvePdfContentIdentity({
        jobRow,
        sourceFingerprint,
        pdfMetadataPatch,
        sourceBytes,
    }: {
        jobRow: PdfIngestionJobRow
        sourceFingerprint: string
        pdfMetadataPatch: PdfMetadata
        sourceBytes: Uint8Array
    }) {
        const storage = this.deps.storage.pdfIngestion
        const { saveContentEntityDeps } = this.deps
        const provisionalContentEntityId = jobRow.content_entity_id
        const finalContentEntityId = mapPdfContentIdDeterministicForWorker({
            fingerprint: sourceFingerprint,
        })
        const canonicalSourceStoragePath = getCanonicalPdfSourceStoragePath({
            contentEntityId: finalContentEntityId,
        })
        const sourceStoragePath =
            await this.canonicalizePdfSourceObjectBestEffort({
                userId: jobRow.user_id,
                fromPath: jobRow.source_storage_path,
                toPath: canonicalSourceStoragePath,
                bytes: sourceBytes,
                jobId: jobRow.id,
            })

        const finalExisting = await this.findPdfContentEntityByFingerprint({
            finalContentEntityId,
            fingerprint: sourceFingerprint,
        })
        const provisionalMetadata = await this.loadContentEntityMetadata({
            contentEntityId: provisionalContentEntityId,
        })
        const identityOptions = {
            ...getPdfIngestionJobOptions(jobRow),
            provisional_content_entity_id: provisionalContentEntityId,
            final_content_entity_id: finalContentEntityId,
            canonical_source_storage_path: sourceStoragePath,
        }

        if (!finalExisting || finalExisting.id === provisionalContentEntityId) {
            const metadata = {
                ...provisionalMetadata,
                ...(pdfMetadataPatch ?? {}),
                canonical_fingerprint: sourceFingerprint,
                pdf_source_fingerprint: sourceFingerprint,
            }
            const { error: updateEntityError } =
                await storage.updateContentEntity(
                    provisionalContentEntityId,
                    {
                        id: finalContentEntityId,
                        external_id: sourceFingerprint,
                        metadata,
                    },
                    'Failed to rekey provisional PDF entity',
                )
            throwIfDatabaseError(
                updateEntityError,
                'Failed to rekey provisional PDF entity',
            )

            await storage.updateIngestionJob(
                jobRow.id,
                {
                    content_entity_id: finalContentEntityId,
                    source_storage_path: sourceStoragePath,
                    options: {
                        ...identityOptions,
                        identity_status: 'resolved',
                    },
                },
                'Failed to patch PDF job identity resolution',
            )

            return {
                contentEntityId: finalContentEntityId,
                sourceStoragePath,
                identityStatus: 'resolved',
            }
        }

        const finalMetadata = pdfMetadataObject(finalExisting.metadata)
        await this.patchContentEntityMetadata({
            contentEntityId: finalExisting.id,
            metadataPatch: {
                ...provisionalMetadata,
                ...finalMetadata,
                ...(pdfMetadataPatch ?? {}),
                canonical_fingerprint: sourceFingerprint,
                pdf_source_fingerprint: sourceFingerprint,
                source_urls: mergeSourceUrls(
                    provisionalMetadata.source_urls,
                    finalMetadata.source_urls,
                ),
            },
        })
        if (jobRow.user_id) {
            await this.linkUserToFinalPdfEntity({
                userId: jobRow.user_id,
                finalContentEntityId: finalExisting.id,
            })
        }

        await storage.updateIngestionJob(
            jobRow.id,
            {
                content_entity_id: finalExisting.id,
                source_storage_path: sourceStoragePath,
                status: 'cancelled',
                finished_at: new Date().toISOString(),
                options: {
                    ...identityOptions,
                    final_content_entity_id: finalExisting.id,
                    identity_status: 'superseded',
                },
            },
            'Failed to supersede duplicate PDF job',
        )

        await storage.deleteContentEntity(provisionalContentEntityId)
        try {
            await saveContentEntityDeps.searchWorkflow.deleteSearchContentPoints(
                {
                    deps: saveContentEntityDeps,
                    contentId: provisionalContentEntityId,
                },
            )
        } catch (error) {
            saveContentEntityDeps.services.backendSentry.captureException(
                error,
                {
                    context: 'pdf-ingestion:delete-provisional-pdf:qdrant-sync',
                    extras: {
                        jobId: jobRow.id,
                        contentId: provisionalContentEntityId,
                    },
                },
            )
            throw error
        }

        return {
            contentEntityId: finalExisting.id,
            sourceStoragePath,
            identityStatus: 'superseded',
        }
    }

    async enrichPdfMetadataFromFirstPages({
        contentEntityId,
        model,
        totalPages = PDF_METADATA_EXTRACTION_PAGE_LIMIT,
    }: {
        contentEntityId: string
        model: string
        totalPages?: number
    }) {
        const existingMetadata = await this.loadContentEntityMetadata({
            contentEntityId,
        })
        if (hasCompletedPdfMetadataExtraction(existingMetadata)) {
            return {
                usage: emptyPdfLlmUsage(),
                extracted: false,
                skippedReason: 'already-extracted',
            }
        }

        const requiredPageCount = getPdfMetadataRequiredPageCount(totalPages)
        if (requiredPageCount === 0) {
            return {
                usage: emptyPdfLlmUsage(),
                extracted: false,
                skippedReason: 'no-pages',
            }
        }

        const pageRows =
            await this.deps.storage.pdfIngestion.listDocumentPagesForMetadata(
                contentEntityId,
                requiredPageCount,
            )

        const pageTexts = (pageRows ?? [])
            .map((page) => ({
                pageNumber: page.page_number,
                text:
                    normalizeMetadataString(
                        page.text,
                        PDF_METADATA_EXTRACTION_MAX_CHARS,
                    ) ?? '',
            }))
            .filter((page) => page.text.length > 0)

        const pageTextByNumber = new Map(
            pageTexts.map((page) => [page.pageNumber, page.text]),
        )
        const hasRequiredFirstPageText = Array.from(
            { length: requiredPageCount },
            (_unused, index) => index + 1,
        ).every((pageNumber) => pageTextByNumber.has(pageNumber))

        if (!hasRequiredFirstPageText) {
            return {
                usage: emptyPdfLlmUsage(),
                extracted: false,
                skippedReason: 'first-pages-not-ready',
            }
        }

        const fileMetadata = pdfMetadataObject(
            existingMetadata.pdf_file_metadata,
        )
        const fileTitle = normalizeMetadataString(
            fileMetadata.Title ?? fileMetadata.title ?? existingMetadata.title,
            500,
        )
        const existingAuthors = Array.isArray(existingMetadata.authors)
            ? existingMetadata.authors.join(', ')
            : null
        const fileAuthor = normalizeMetadataString(
            fileMetadata.Author ?? fileMetadata.author ?? existingAuthors,
            500,
        )
        const fileKeywords = normalizeMetadataString(
            fileMetadata.Keywords ??
                fileMetadata.keywords ??
                existingMetadata.keywords,
            1000,
        )
        const fileDate = normalizePublicationDate(
            fileMetadata.Date ??
                fileMetadata['dc:date'] ??
                fileMetadata.CreationDate ??
                fileMetadata.ModDate ??
                (typeof existingMetadata.published_at === 'number'
                    ? new Date(existingMetadata.published_at).toISOString()
                    : undefined),
        )
        const prompt = [
            'You are extracting bibliographic metadata from the first pages of a PDF.',
            'Return only valid JSON with this exact shape:',
            '{"title": string | null, "authors": string[], "date": string | null, "abstract": string | null, "abstract_source": "explicit" | "generated" | null, "confidence": {"title": "low" | "medium" | "high", "authors": "low" | "medium" | "high", "date": "low" | "medium" | "high", "abstract": "low" | "medium" | "high"}}',
            'Rules:',
            '- Prefer a title visibly presented as the document/article/paper title.',
            '- Do not use running headers, journal names, DOI lines, URLs, file names, or section headings as title.',
            '- Authors should be personal or organizational authors listed near the title.',
            '- Date should be the publication date, issue date, or article date shown in the document. Do not use download, access, print, copyright-only, or PDF creation dates unless no better document date exists.',
            `- If an explicit abstract is present, copy or lightly clean it and set abstract_source to "explicit".`,
            `- If no explicit abstract is present, create a concise ~${PDF_GENERATED_ABSTRACT_TARGET_WORDS}-word abstract from the provided first pages and set abstract_source to "generated".`,
            '- For abstract text, never use framing language such as "This document", "This article", "This paper", or "The document"; talk factually about the content itself.',
            '- Do not repeat the title or author names in the abstract.',
            '- Do not repeat ads, discounts, promotional offers, sponsorships, coupon codes, or similar promotional material in the abstract.',
            '- The abstract should give an overview of the content itself.',
            '- If uncertain, use null or empty arrays and low confidence.',
            '',
            'PDF file metadata:',
            `Title: ${fileTitle ?? ''}`,
            `Author: ${fileAuthor ?? ''}`,
            `Keywords: ${fileKeywords ?? ''}`,
            `Date: ${fileDate ?? ''}`,
            '',
            ...pageTexts.map(
                (page) => `Page ${page.pageNumber}:\n${page.text}`,
            ),
        ].join('\n')

        const response = await this.openRouterChat({
            model,
            processingJobId: `pdf-metadata:${contentEntityId}`,
            messages: [
                {
                    role: 'user',
                    content: prompt,
                },
            ],
        })
        const extraction = parsePdfMetadataExtractionResponse(response.content)
        if (!extraction) {
            throw new Error('PDF metadata extraction returned invalid JSON')
        }

        const chosenTitle = chooseBestPdfTitle({
            fileTitle,
            llmTitle: extraction.title,
            llmConfidence: extraction.confidence.title,
        })
        const authors =
            extraction.authors.length > 0
                ? extraction.authors
                : normalizeAuthors([fileAuthor])
        const date = extraction.date ?? fileDate
        const publishedAt = normalizePdfPublishedAt(date)
        const extractedAt = new Date().toISOString()
        const { date: _dateConfidence, ...pdfLlmConfidence } =
            extraction.confidence
        const metadataPatch = {
            title: chosenTitle.title,
            authors,
            ...(publishedAt ? { published_at: publishedAt } : {}),
            abstract: extraction.abstract ?? null,
            abstract_source: extraction.abstract_source,
            pdf_llm_metadata: {
                title: extraction.title,
                authors: extraction.authors,
                abstract: extraction.abstract,
                abstract_source: extraction.abstract_source,
                confidence: pdfLlmConfidence,
                extracted_from_pages: pageTexts.map((page) => page.pageNumber),
                extracted_at: extractedAt,
            },
            pdf_title_candidates: {
                chosen: chosenTitle.title,
                chosen_source: chosenTitle.source,
                file_metadata_title: fileTitle,
                llm_title: extraction.title,
            },
            pdf_metadata_extraction_error: null,
        }

        await this.patchContentEntityMetadata({
            contentEntityId,
            metadataPatch,
        })

        return {
            usage: {
                prompt_tokens: response.usage?.prompt_tokens ?? 0,
                completion_tokens: response.usage?.completion_tokens ?? 0,
                total_tokens: response.usage?.total_tokens ?? 0,
            },
            extracted: true,
        }
    }

    async enrichPdfMetadataFromFirstPagesBestEffort({
        contentEntityId,
        model,
        totalPages,
        jobId,
    }: {
        contentEntityId: string
        model: string
        totalPages: number
        jobId?: string
    }) {
        try {
            return await this.enrichPdfMetadataFromFirstPages({
                contentEntityId,
                model,
                totalPages,
            })
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error)
            this.deps.services.logger.error(
                '[pdf-ingestion-runner] Metadata extraction failed',
                { jobId, contentEntityId, error },
            )
            try {
                await this.patchContentEntityMetadata({
                    contentEntityId,
                    metadataPatch: {
                        pdf_metadata_extraction_error: message,
                    },
                })
            } catch (patchError) {
                this.deps.services.logger.error(
                    '[pdf-ingestion-runner] Metadata extraction error patch failed',
                    { jobId, contentEntityId, error: patchError },
                )
            }

            return {
                usage: emptyPdfLlmUsage(),
                extracted: false,
                error: message,
            }
        }
    }

    createPageFailureOutcome({
        pageRow,
        error,
        pageJobMaxAttempts,
    }: {
        pageRow: PdfClaimedPageRow
        error: unknown
        pageJobMaxAttempts: number
    }) {
        const message = getPageJobErrorMessage(error)
        const nextAttempt = Number(pageRow.attempts ?? 0) + 1
        const maxAttempts = Math.max(
            1,
            Number(pageRow.max_attempts ?? pageJobMaxAttempts),
        )
        const shouldFailPermanently = nextAttempt >= maxAttempts
        const retryAt = shouldFailPermanently
            ? null
            : new Date(
                  Date.now() + calculatePageRetryDelayMs(nextAttempt),
              ).toISOString()

        return {
            ok: false as const,
            pageJobId: pageRow.page_job_id,
            status: shouldFailPermanently ? 'failed' : 'pending',
            attempts: nextAttempt,
            last_error: message,
            next_retry_at: retryAt,
            finished_at: shouldFailPermanently
                ? new Date().toISOString()
                : null,
        }
    }

    async processPageLane({
        lane,
        claimPageJobs,
        processPageJob,
        applyPageOutcomes,
        pageJobMaxAttempts,
        onPageCompleted,
        logPrefix,
        getRefillClaimSize,
    }: PdfLaneOptions & {
        getRefillClaimSize: () => number
        onPageCompleted: (usage: PdfLlmUsage) => void
        logPrefix: string
    }) {
        const claimedQueue: PdfClaimedPageRow[] = []
        let hasMoreDatabasePages = true
        let refillPromise: Promise<number> | null = null
        let claimedCount = 0
        let completedCount = 0
        let retriedOrFailedCount = 0

        const claimIntoQueue = async (limit: number) => {
            if (!limit || limit <= 0) {
                return 0
            }

            const claimStartedAt = Date.now()
            const claimedPageRows = await claimPageJobs({
                lane,
                limit,
            })
            const claimDurationMs = Date.now() - claimStartedAt
            claimedQueue.push(...claimedPageRows)
            claimedCount += claimedPageRows.length

            this.deps.services.logger.info('PDF page lane claim', {
                context: logPrefix,
                lane: lane.laneIndex + 1,
                requested: limit,
                claimed: claimedPageRows.length,
                claimMs: claimDurationMs,
            })

            return claimedPageRows.length
        }

        const refillQueueOnce = async () => {
            if (!lane.refillFromDatabase || !hasMoreDatabasePages) {
                return
            }

            if (!refillPromise) {
                const refillClaimSize = getRefillClaimSize()
                if (refillClaimSize <= 0) {
                    hasMoreDatabasePages = false
                    return
                }

                refillPromise = claimIntoQueue(refillClaimSize).finally(() => {
                    refillPromise = null
                })
            }

            const claimed = await refillPromise
            hasMoreDatabasePages = claimed > 0
        }

        await claimIntoQueue(lane.initialClaimSize)

        const processNextPage = async (pageRow: PdfClaimedPageRow) => {
            let result
            try {
                const usage = await processPageJob(pageRow)
                result = {
                    ok: true as const,
                    usage,
                    pageJobId: pageRow.page_job_id,
                }
            } catch (error) {
                result = this.createPageFailureOutcome({
                    pageRow,
                    error,
                    pageJobMaxAttempts,
                })
            }

            if (result.ok) {
                completedCount += 1
                await applyPageOutcomes({
                    completedPageJobIds: [result.pageJobId],
                    failedUpdates: [],
                })
                onPageCompleted(result.usage)
                return
            }

            retriedOrFailedCount += 1
            await applyPageOutcomes({
                completedPageJobIds: [],
                failedUpdates: [
                    {
                        page_job_id: result.pageJobId,
                        status: result.status,
                        attempts: result.attempts,
                        last_error: result.last_error,
                        next_retry_at: result.next_retry_at,
                        finished_at: result.finished_at,
                    },
                ],
            })
        }

        const worker = async () => {
            while (true) {
                let pageRow = claimedQueue.shift()
                if (
                    !pageRow &&
                    lane.refillFromDatabase &&
                    hasMoreDatabasePages
                ) {
                    await refillQueueOnce()
                    pageRow = claimedQueue.shift()
                }

                if (!pageRow) {
                    break
                }

                await processNextPage(pageRow)
            }
        }

        const workerCount = Math.max(
            1,
            Math.min(lane.activeConcurrency, claimedQueue.length || 1),
        )
        const startedAt = Date.now()
        await Promise.all(Array.from({ length: workerCount }, () => worker()))

        this.deps.services.logger.info('PDF page lane summary', {
            context: logPrefix,
            lane: lane.laneIndex + 1,
            claimed: claimedCount,
            completed: completedCount,
            retriedOrFailed: retriedOrFailedCount,
            processMs: Date.now() - startedAt,
        })

        return {
            claimedCount,
            completedCount,
            retriedOrFailedCount,
        }
    }

    async processPdfPagesWithLaneScheduler({
        totalPages,
        claimPageJobs,
        processPageJob,
        applyPageOutcomes,
        pageJobMaxAttempts,
        onPageCompleted = () => {},
        logPrefix = '[pdf-ingestion-runner]',
    }: {
        totalPages: number
        claimPageJobs: PdfLaneOptions['claimPageJobs']
        processPageJob: PdfLaneOptions['processPageJob']
        applyPageOutcomes: PdfLaneOptions['applyPageOutcomes']
        pageJobMaxAttempts: number
        onPageCompleted?: (usage: PdfLlmUsage) => void
        logPrefix?: string
    }) {
        const plan = buildPdfPageProcessingPlan(totalPages)

        this.deps.services.logger.info('PDF page scheduler start', {
            context: logPrefix,
            strategy: plan.strategy,
            totalPages: plan.totalPages,
            laneCount: plan.lanes.length,
            laneClaims: plan.lanes.map((lane) => lane.initialClaimSize),
            laneConcurrency: plan.lanes.map((lane) => lane.activeConcurrency),
        })

        let remainingRefillClaimBudget = Math.max(
            0,
            plan.totalPages -
                plan.lanes.reduce(
                    (sum, lane) => sum + lane.initialClaimSize,
                    0,
                ),
        )

        const laneResults = await Promise.all(
            plan.lanes.map((lane) =>
                this.processPageLane({
                    lane,
                    claimPageJobs,
                    processPageJob,
                    applyPageOutcomes,
                    pageJobMaxAttempts,
                    onPageCompleted,
                    logPrefix,
                    getRefillClaimSize: () => {
                        if (
                            !lane.refillFromDatabase ||
                            remainingRefillClaimBudget <= 0
                        ) {
                            return 0
                        }

                        const claimSize = Math.min(
                            lane.refillClaimSize,
                            remainingRefillClaimBudget,
                        )
                        remainingRefillClaimBudget -= claimSize
                        return claimSize
                    },
                }),
            ),
        )

        return {
            plan,
            claimedCount: laneResults.reduce(
                (sum, result) => sum + result.claimedCount,
                0,
            ),
            completedCount: laneResults.reduce(
                (sum, result) => sum + result.completedCount,
                0,
            ),
            retriedOrFailedCount: laneResults.reduce(
                (sum, result) => sum + result.retriedOrFailedCount,
                0,
            ),
        }
    }

    async processSinglePdfPage({
        renderer,
        model,
        basePrompt,
        reasoning = false,
        includeExtractedImages,
        contentEntityId,
        pageNumber,
        jobId,
        saveRenderedCoverImageBestEffort = this.saveRenderedPdfCoverImageBestEffort.bind(
            this,
        ),
    }: PdfSinglePageOptions): Promise<PdfLlmUsage> {
        const pageStartedAt = performance.now()
        try {
            const extractionStartedAt = performance.now()
            let pagePng
            const extractedRasters = []
            try {
                const renderedPage = await renderer.renderPage(
                    pageNumber,
                    includeExtractedImages,
                )
                pagePng = renderedPage.png
                if (pageNumber === 1 && renderedPage.cover) {
                    await saveRenderedCoverImageBestEffort({
                        contentEntityId,
                        renderedCover: renderedPage.cover,
                        jobId,
                    })
                }

                if (includeExtractedImages) {
                    const { positionCandidates } = renderedPage
                    if (!positionCandidates) {
                        throw new Error(
                            'PDF renderer returned no image position candidates',
                        )
                    }
                    const images = await renderer.extractPageImages(pageNumber)

                    for (
                        let imageIndex = 0;
                        imageIndex < images.length;
                        imageIndex += 1
                    ) {
                        const { image, imagePng } = images[imageIndex]
                        const oneBasedImageIndex = imageIndex + 1
                        const position = buildPdfImagePositionMetadata({
                            positionCandidates,
                            image,
                            imageIndex: oneBasedImageIndex,
                        })

                        extractedRasters.push(
                            await this.saveExtractedPdfImageSelector({
                                pdfContentEntityId: contentEntityId,
                                pageNumber,
                                imageIndex: oneBasedImageIndex,
                                image,
                                imagePng,
                                position,
                            }),
                        )
                    }
                }
            } finally {
                this.deps.services.logger.info(
                    '[pdf-ingestion-runner] PDF page file extraction and saving completed',
                    {
                        contentEntityId,
                        pageNumber,
                        durationMs: performance.now() - extractionStartedAt,
                    },
                )
            }

            const extractedImageBlock =
                extractedRasters.length === 0
                    ? ''
                    : `\n\nExtracted image references for this page:\n${extractedRasters
                          .map(
                              (image) =>
                                  `- [ImageRef:${image.id}] storage=${image.storagePath}`,
                          )
                          .join(
                              '\n',
                          )}\n\nWhen one of these extracted images matches a visual element, put the exact [ImageRef:<id>] value, including the square brackets and prefix, in the source_ref attribute of that visual's <memex_pdf_image> marker. If there are multiple clearly separated panels, subfigures, side-by-side plots, or charts, write a separate marker for each distinct visual element.`
            const pagePrompt = `${basePrompt}\n\nPage number: ${pageNumber}.${extractedImageBlock}`
            const pagePngBase64 = toBase64(pagePng)

            const messageContent = [
                {
                    type: 'text',
                    text: pagePrompt,
                },
                {
                    type: 'image_url',
                    image_url: {
                        url: `data:image/png;base64,${pagePngBase64}`,
                    },
                },
            ]

            for (const extractedImage of extractedRasters) {
                messageContent.push({
                    type: 'text',
                    text: `Extracted image ${extractedImage.id}`,
                })
                messageContent.push({
                    type: 'image_url',
                    image_url: {
                        url: extractedImage.dataUrl,
                    },
                })
            }

            const extractedImageDataUrlChars = extractedRasters.reduce(
                (sum, image) => sum + image.dataUrl.length,
                0,
            )
            this.deps.services.logger.info(
                '[pdf-ingestion-runner] PDF page OCR request stats',
                {
                    contentEntityId,
                    pageNumber,
                    model,
                    dpi: PDF_RENDER_DPI,
                    promptChars: pagePrompt.length,
                    pagePngBytes: pagePng.byteLength,
                    pagePngBase64Chars: pagePngBase64.length,
                    extractedImageCount: extractedRasters.length,
                    extractedImageDataUrlChars,
                },
            )

            const ocrStartedAt = performance.now()
            let response
            try {
                response = await this.openRouterChat({
                    model,
                    processingJobId:
                        jobId ?? `pdf-page:${contentEntityId}:${pageNumber}`,
                    reasoning,
                    messages: [
                        {
                            role: 'user',
                            content: messageContent,
                        },
                    ],
                })
            } finally {
                this.deps.services.logger.info(
                    '[pdf-ingestion-runner] PDF page OCR analysis ended',
                    {
                        contentEntityId,
                        pageNumber,
                        durationMs: performance.now() - ocrStartedAt,
                    },
                )
            }

            const pageMarkdown = extractPageMarkdown(response.content)

            await this.deps.storage.pdfIngestion.upsertDocumentPage({
                content_entity_id: contentEntityId,
                page_number: pageNumber,
                text: pageMarkdown,
            })

            return {
                prompt_tokens: response.usage?.prompt_tokens ?? 0,
                completion_tokens: response.usage?.completion_tokens ?? 0,
                total_tokens: response.usage?.total_tokens ?? 0,
            }
        } finally {
            this.deps.services.logger.info(
                '[pdf-ingestion-runner] PDF page processing completed',
                {
                    contentEntityId,
                    pageNumber,
                    durationMs: performance.now() - pageStartedAt,
                },
            )
        }
    }

    async fetchPdfIngestionJob({ jobId }: { jobId: string }) {
        return this.deps.storage.pdfIngestion.getIngestionJob(jobId)
    }

    async fetchPendingPdfAutoTaggingRequests({
        contentEntityId,
    }: {
        contentEntityId: string
    }) {
        const data =
            await this.deps.storage.pdfIngestion.listPendingAutoTaggingRequests(
                contentEntityId,
            )
        return data.filter(
            (request): request is { id: string; user_id: string } =>
                typeof request.id === 'string' &&
                typeof request.user_id === 'string' &&
                request.user_id.trim().length > 0,
        )
    }

    async openPdfIngestionJobDocument({
        jobRow,
        rendererSession,
    }: PdfOpenJobOptions): Promise<PdfOpenedJobDocument> {
        const storage = this.deps.storage.pdfIngestion
        let sourcePdfBytes = null
        let sourceDownloadError = null
        const sourceBucket = this.getPdfSourceStorageBucket()
        ;({ data: sourcePdfBytes, error: sourceDownloadError } =
            await storage.downloadObject({
                bucket: sourceBucket,
                path: jobRow.source_storage_path,
            }))
        if (
            sourceDownloadError &&
            sourceBucket !== LEGACY_PDF_SOURCE_STORAGE_BUCKET
        ) {
            this.deps.services.logger.warn(
                '[pdf-ingestion-runner] Source download failed; trying legacy bucket',
                {
                    sourceBucket,
                    legacyBucket: LEGACY_PDF_SOURCE_STORAGE_BUCKET,
                    storagePath: jobRow.source_storage_path,
                },
            )
            ;({ data: sourcePdfBytes, error: sourceDownloadError } =
                await storage.downloadObject({
                    bucket: LEGACY_PDF_SOURCE_STORAGE_BUCKET,
                    path: jobRow.source_storage_path,
                }))
        }

        let sourceBytes = null
        if (sourceDownloadError) {
            const sourceUrl = getPdfIngestionJobSourceUrl(jobRow)
            if (!sourceUrl) {
                throw normalizeError(
                    sourceDownloadError,
                    'Failed to download source PDF',
                )
            }

            this.deps.services.logger.info(
                '[pdf-ingestion-runner] Fetching source PDF from queued source URL',
                { jobId: jobRow.id },
            )
            const userId =
                'ingestion_job_id' in jobRow
                    ? (await storage.getIngestionJob(jobRow.ingestion_job_id))
                          ?.user_id
                    : jobRow.user_id
            if (!userId) throw new Error('Missing PDF ingestion owner')
            sourceBytes = await this.fetchPdfSourceBytes(sourceUrl)
            await this.uploadPdfSourceBytes({
                userId,
                sourceStoragePath: jobRow.source_storage_path,
                bytes: sourceBytes,
            })
        } else {
            if (!sourcePdfBytes)
                throw new Error('Source PDF download returned no data')
            sourceBytes = new Uint8Array(await sourcePdfBytes.arrayBuffer())
        }

        return this.openPdfSourceDocumentBytes({
            sourceBytes,
            rendererSession,
        })
    }

    async openPdfSourceDocumentBytes({
        sourceBytes,
        rendererSession,
    }: {
        sourceBytes: Uint8Array
        rendererSession?: PdfRenderingSession
    }): Promise<PdfOpenedJobDocument> {
        const sourceFingerprint = hashPdfBytes(sourceBytes)
        const renderer =
            await this.deps.services.pdfDocumentRenderer.openDocument(
                sourceBytes,
                rendererSession,
            )
        return {
            renderer,
            totalPages: renderer.totalPages,
            sourceBytes,
            sourceFingerprint,
            pdfMetadataPatch: extractPdfFileMetadataPatch({
                fileMetadata: renderer.fileMetadata,
                totalPages: renderer.totalPages,
            }),
        }
    }

    async patchPdfFileMetadataBestEffort({
        contentEntityId,
        metadataPatch,
        jobId,
    }: {
        contentEntityId: string
        metadataPatch: PdfMetadata
        jobId?: string
    }) {
        if (!metadataPatch || typeof metadataPatch !== 'object') {
            return
        }

        try {
            await this.patchContentEntityMetadata({
                contentEntityId,
                metadataPatch,
            })
        } catch (error) {
            this.deps.services.logger.warn(
                '[pdf-ingestion-runner] PDF file metadata patch failed',
                { jobId, contentEntityId, error },
            )
        }
    }

    async markPdfIngestionJobFailed({
        jobRow,
        message,
    }: {
        jobRow: PdfIngestionJobRow
        message: string
    }) {
        await this.deps.storage.pdfIngestion.updateIngestionJob(
            jobRow.id,
            {
                status: 'failed',
                error_message: message,
                finished_at: new Date().toISOString(),
            },
            'Failed to mark PDF ingestion job as failed',
        )

        await this.patchContentEntityMetadata({
            contentEntityId: jobRow.content_entity_id,
            metadataPatch: {
                status: 'failed',
                ingestion_error: message,
            },
        })
    }

    async initializePdfIngestionJob({
        triggerIndexContent = (input) =>
            this.triggerIndexContentBestEffort(input),
        triggerAutoTagContent = (input) =>
            this.triggerAutoTagContentBestEffort(input),
        jobId,
        pageJobMaxAttempts,
        openJobDocument = this.openPdfIngestionJobDocument.bind(this),
        ownsJobDocument = true,
        finalizeJob = this.finalizePdfIngestionJob.bind(this),
    }: PdfInitializeJobOptions): Promise<PdfIngestionStageResult> {
        const storage = this.deps.storage.pdfIngestion
        const startedAt = Date.now()
        this.deps.services.logger.info(
            '[pdf-ingestion-runner] Parent initialization started',
            { jobId },
        )
        const jobRow = await this.fetchPdfIngestionJob({ jobId })
        if (!jobRow) {
            this.deps.services.logger.info(
                '[pdf-ingestion-runner] Skipping parent initialization because the job is missing',
                { jobId },
            )
            return { success: true, status: 'noop', message: 'Job not found' }
        }
        if (jobRow.status === 'completed') {
            this.deps.services.logger.info(
                '[pdf-ingestion-runner] Skipping parent initialization because the job is complete',
                { jobId },
            )
            return {
                success: true,
                status: 'noop',
                message: 'Job already completed',
            }
        }
        if (jobRow.status === 'failed' || jobRow.status === 'cancelled') {
            return {
                success: true,
                status: 'noop',
                message: `Job already finalized with status ${jobRow.status}`,
            }
        }

        if (jobRow.status === 'running' && jobRow.total_pages > 0) {
            return {
                success: true,
                status: 'noop',
                message: 'Job already initialized',
            }
        }

        const runningPatch: {
            status: string
            finished_at: null
            error_message: null
            started_at?: string
        } = {
            status: 'running',
            finished_at: null,
            error_message: null,
        }
        if (!jobRow.started_at) {
            runningPatch.started_at = new Date().toISOString()
        }

        await storage.updateIngestionJob(
            jobRow.id,
            runningPatch,
            'Failed to mark PDF ingestion job as running',
        )

        let openedDocument
        try {
            openedDocument = await openJobDocument({
                jobRow,
            })
            const {
                totalPages,
                pdfMetadataPatch,
                sourceFingerprint,
                sourceBytes,
            } = openedDocument
            const shouldResolveProvisionalIdentity = Boolean(
                getPdfIngestionJobOptions(jobRow).provisional_content_entity_id,
            )
            const identityResolution = shouldResolveProvisionalIdentity
                ? await this.resolvePdfContentIdentity({
                      jobRow,
                      sourceFingerprint,
                      pdfMetadataPatch,
                      sourceBytes,
                  })
                : {
                      contentEntityId: jobRow.content_entity_id,
                      sourceStoragePath: jobRow.source_storage_path,
                      identityStatus: 'legacy',
                  }
            jobRow.content_entity_id = identityResolution.contentEntityId
            jobRow.source_storage_path = identityResolution.sourceStoragePath

            await storage.updateIngestionJob(
                jobRow.id,
                { total_pages: totalPages },
                'Failed to update PDF ingestion total page count',
            )

            if (!shouldResolveProvisionalIdentity) {
                await this.patchPdfFileMetadataBestEffort({
                    contentEntityId: jobRow.content_entity_id,
                    metadataPatch: {
                        ...(pdfMetadataPatch ?? {}),
                        ...(sourceFingerprint
                            ? {
                                  canonical_fingerprint: sourceFingerprint,
                                  pdf_source_fingerprint: sourceFingerprint,
                              }
                            : {}),
                    },
                    jobId: jobRow.id,
                })

                if (sourceFingerprint) {
                    await this.patchPdfSourceFingerprintBestEffort({
                        contentEntityId: jobRow.content_entity_id,
                        fingerprint: sourceFingerprint,
                        jobId: jobRow.id,
                    })
                }
            }

            if (identityResolution.identityStatus === 'superseded') {
                return {
                    success: true,
                    status: 'noop',
                    message: 'PDF already exists; provisional job superseded',
                    contentEntityId: identityResolution.contentEntityId,
                }
            }

            await storage.seedPageJobs({
                p_ingestion_job_id: jobRow.id,
                p_total_pages: totalPages,
                p_default_max_attempts: Math.max(1, pageJobMaxAttempts),
                p_completed_pages: Math.max(0, jobRow.processed_pages ?? 0),
            })

            await storage.syncPageJobsFromPages(jobRow.id)

            await finalizeJob({
                triggerIndexContent,
                triggerAutoTagContent,
                jobId: jobRow.id,
                usageDelta: emptyPdfLlmUsage(),
            })

            this.deps.services.logger.info(
                '[pdf-ingestion-runner] Parent initialization completed',
                { jobId, totalPages, durationMs: Date.now() - startedAt },
            )

            return {
                success: true,
                status: 'running',
                message: `Initialized ${totalPages} PDF pages`,
                ...(shouldResolveProvisionalIdentity
                    ? { contentEntityId: identityResolution.contentEntityId }
                    : {}),
            }
        } catch (error) {
            const message = getErrorMessage(error)
            await this.markPdfIngestionJobFailed({ jobRow, message })

            return {
                success: false,
                status: 'failed',
                message,
            }
        } finally {
            if (ownsJobDocument) await openedDocument?.renderer.destroy()
        }
    }

    async applyPdfPageOutcome({
        completedPageJobIds,
        failedUpdates,
    }: {
        completedPageJobIds: string[]
        failedUpdates: PdfFailedPageUpdate[]
    }) {
        if (completedPageJobIds.length === 0 && failedUpdates.length === 0) {
            return
        }

        await this.deps.storage.pdfIngestion.applyPageJobOutcomes({
            p_completed_page_job_ids: completedPageJobIds,
            p_failed_updates: failedUpdates,
        })
    }

    async processPdfIngestionPageBatch({
        triggerIndexContent = (input) =>
            this.triggerIndexContentBestEffort(input),
        triggerAutoTagContent = (input) =>
            this.triggerAutoTagContentBestEffort(input),
        pageStaleInterval,
        pageJobMaxAttempts,
        pageClaimBatchSize,
        ingestionJobId = null,
        processSinglePage = this.processSinglePdfPage.bind(this),
        openJobDocument = this.openPdfIngestionJobDocument.bind(this),
        finalizeJob = this.finalizePdfIngestionJob.bind(this),
    }: PdfPageBatchOptions): Promise<PdfPageBatchResult> {
        const claimedPageRows =
            await this.deps.storage.pdfIngestion.claimPageJobs({
                p_limit: Math.max(1, pageClaimBatchSize),
                p_stale_after: pageStaleInterval,
                p_ingestion_job_id: ingestionJobId ?? undefined,
            })

        const pageRows = (claimedPageRows ?? []).map(normalizeClaimedPageRow)
        this.deps.services.logger.info(
            '[pdf-ingestion-runner] Page batch claim',
            {
                requested: Math.max(1, pageClaimBatchSize),
                claimed: pageRows.length,
            },
        )

        if (pageRows.length === 0) {
            return {
                claimedCount: 0,
                completedCount: 0,
                retriedOrFailedCount: 0,
                finalizedCount: 0,
            }
        }

        const usageByJobId = new Map<string, PdfLlmUsage>()
        const affectedJobIds = new Set<string>()
        const documentContextByJobId = new Map<
            string,
            Promise<PdfOpenedJobDocument>
        >()
        const rendererSession =
            this.deps.services.pdfDocumentRenderer.createSession()
        const getDocumentContext = async (
            pageRow: PdfPageJobRow,
        ): Promise<PdfOpenedJobDocument> => {
            if (!documentContextByJobId.has(pageRow.ingestion_job_id)) {
                documentContextByJobId.set(
                    pageRow.ingestion_job_id,
                    openJobDocument({
                        jobRow: pageRow,
                        rendererSession,
                    }),
                )
            }

            return documentContextByJobId.get(pageRow.ingestion_job_id)!
        }

        let nextIndex = 0
        let completedCount = 0
        let retriedOrFailedCount = 0

        const worker = async () => {
            while (nextIndex < pageRows.length) {
                const pageRow = pageRows[nextIndex]
                nextIndex += 1
                affectedJobIds.add(pageRow.ingestion_job_id)

                try {
                    const { renderer } = await getDocumentContext(pageRow)
                    const usage = await processSinglePage({
                        renderer,
                        model:
                            pageRow.model?.trim() || DEFAULT_PDF_VISION_MODEL,
                        basePrompt:
                            pageRow.transcription_prompt?.trim() ||
                            DEFAULT_PDF_VISION_PROMPT,
                        reasoning: false,
                        includeExtractedImages:
                            pageRow.include_extracted_images,
                        contentEntityId: pageRow.content_entity_id,
                        pageNumber: pageRow.page_number,
                        jobId: pageRow.ingestion_job_id,
                    })

                    completedCount += 1
                    addUsageToMap(usageByJobId, pageRow.ingestion_job_id, usage)
                    await this.applyPdfPageOutcome({
                        completedPageJobIds: [pageRow.page_job_id],
                        failedUpdates: [],
                    })
                } catch (error) {
                    retriedOrFailedCount += 1
                    const result = this.createPageFailureOutcome({
                        pageRow,
                        error,
                        pageJobMaxAttempts,
                    })
                    await this.applyPdfPageOutcome({
                        completedPageJobIds: [],
                        failedUpdates: [
                            {
                                page_job_id: result.pageJobId,
                                status: result.status,
                                attempts: result.attempts,
                                last_error: result.last_error,
                                next_retry_at: result.next_retry_at,
                                finished_at: result.finished_at,
                            },
                        ],
                    })
                }
            }
        }

        const workerCount = Math.max(
            1,
            Math.min(PDF_PAGE_LANE_ACTIVE_LIMIT, pageRows.length),
        )
        const outcomes = await Promise.allSettled(
            Array.from({ length: workerCount }, () => worker()),
        )
        let cleanupOutcomes
        try {
            // A failed outcome write must not close a document while another page
            // still renders. All page workers settle before any renderer exits.
            cleanupOutcomes = await Promise.allSettled(
                [...documentContextByJobId.values()].map(
                    async (contextPromise) => {
                        let context
                        try {
                            context = await contextPromise
                        } catch {
                            return // Partial-open cleanup belongs to the opener.
                        }
                        await context.renderer.destroy()
                    },
                ),
            )
        } finally {
            documentContextByJobId.clear()
            await rendererSession.destroy()
        }
        const failedWorker = outcomes.find(
            (outcome) => outcome.status === 'rejected',
        )
        if (failedWorker) throw failedWorker.reason
        for (const outcome of cleanupOutcomes) {
            if (outcome.status === 'rejected') {
                this.deps.services.logger.warn(
                    '[pdf-ingestion-runner] PDF document cleanup failed; renderer process terminated',
                    { error: outcome.reason },
                )
            }
        }

        for (const jobId of affectedJobIds) {
            await finalizeJob({
                triggerIndexContent,
                triggerAutoTagContent,
                jobId,
                usageDelta: usageByJobId.get(jobId) ?? emptyPdfLlmUsage(),
            })
        }

        this.deps.services.logger.info(
            '[pdf-ingestion-runner] Page batch summary',
            {
                claimed: pageRows.length,
                completed: completedCount,
                retriedOrFailed: retriedOrFailedCount,
                finalized: affectedJobIds.size,
            },
        )

        return {
            claimedCount: pageRows.length,
            completedCount,
            retriedOrFailedCount,
            finalizedCount: affectedJobIds.size,
        }
    }

    async finalizePdfIngestionJob({
        jobId,
        usageDelta = emptyPdfLlmUsage(),
        triggerIndexContent = (input) =>
            this.triggerIndexContentBestEffort(input),
        triggerAutoTagContent = (input) =>
            this.triggerAutoTagContentBestEffort(input),
    }: PdfFinalizeJobOptions): Promise<PdfIngestionStageResult> {
        const storage = this.deps.storage.pdfIngestion
        const jobRow = await this.fetchPdfIngestionJob({ jobId })
        if (!jobRow) {
            return { success: true, status: 'noop', message: 'Job not found' }
        }
        if (jobRow.status === 'completed') {
            return {
                success: true,
                status: 'completed',
                message: 'Job already completed',
            }
        }
        if (jobRow.status === 'failed' || jobRow.status === 'cancelled') {
            return {
                success: true,
                status: jobRow.status,
                message: `Job already finalized with status ${jobRow.status}`,
            }
        }

        const summaryRows = await storage.summarizePageJobs(jobRow.id)

        const summary = summaryRows?.[0] ?? {
            total_count: 0,
            completed_count: 0,
            pending_count: 0,
            running_count: 0,
            failed_count: 0,
            first_failed_error: null,
        }
        const totalPages = Math.max(
            jobRow.total_pages ?? 0,
            summary.total_count,
        )
        let usage = addPdfUsage(pdfMetadataObject(jobRow.usage), usageDelta)

        if (summary.failed_count > 0) {
            const failureMessage =
                summary.first_failed_error ||
                'One or more PDF pages exceeded max attempts'
            await storage.updateIngestionJob(
                jobRow.id,
                {
                    status: 'failed',
                    error_message: failureMessage,
                    finished_at: new Date().toISOString(),
                    processed_pages: summary.completed_count,
                    usage,
                },
                'Failed to mark PDF ingestion job as failed',
            )

            await this.patchContentEntityMetadata({
                contentEntityId: jobRow.content_entity_id,
                metadataPatch: {
                    status: 'failed',
                    ingestion_error: failureMessage,
                },
            })

            return {
                success: false,
                status: 'failed',
                message: failureMessage,
            }
        }

        const metadataEnrichment =
            await this.enrichPdfMetadataFromFirstPagesBestEffort({
                contentEntityId: jobRow.content_entity_id,
                model: jobRow.model?.trim() || DEFAULT_PDF_VISION_MODEL,
                totalPages,
                jobId,
            })
        usage = addPdfUsage(usage, metadataEnrichment.usage)

        // Start indexing after at least two pages are complete, while more
        // pages remain. The metadata step above handles the abstract.
        if (
            summary.completed_count >= PDF_METADATA_EXTRACTION_PAGE_LIMIT &&
            summary.completed_count < totalPages
        ) {
            void triggerIndexContent({
                contentEntityId: jobRow.content_entity_id,
            }).catch((error) => {
                this.deps.services.logger.error(
                    '[pdf-ingestion-runner] Early summary index dispatch threw',
                    { contentEntityId: jobRow.content_entity_id, error },
                )
            })
        }

        if (summary.completed_count < totalPages) {
            await storage.updateIngestionJob(
                jobRow.id,
                {
                    status: 'running',
                    finished_at: null,
                    error_message: null,
                    processed_pages: summary.completed_count,
                    usage,
                },
                'Failed to mark PDF ingestion job as running',
            )

            return {
                success: true,
                status: 'running',
                message: `Processed ${summary.completed_count} of ${totalPages} pages`,
            }
        }

        await this.patchContentEntityMetadata({
            contentEntityId: jobRow.content_entity_id,
            metadataPatch: {
                status: 'indexing-done',
                last_ingested_at: new Date().toISOString(),
                ingestion_error: null,
            },
        })

        await storage.updateIngestionJob(
            jobRow.id,
            {
                status: 'completed',
                finished_at: new Date().toISOString(),
                total_pages: totalPages,
                processed_pages: summary.completed_count,
                error_message: null,
                usage,
            },
            'Failed to mark PDF ingestion job as completed',
        )

        const pendingAutoTaggingRequests =
            await this.fetchPendingPdfAutoTaggingRequests({
                contentEntityId: jobRow.content_entity_id,
            })

        // Dispatch indexing and pending auto-tagging after ingestion completes.
        // A dispatch failure here does not change the completed ingestion status.
        void triggerIndexContent({
            contentEntityId: jobRow.content_entity_id,
        }).catch((error) => {
            this.deps.services.logger.error(
                '[pdf-ingestion-runner] Index-content dispatch threw',
                { contentEntityId: jobRow.content_entity_id, error },
            )
        })
        await Promise.all(
            pendingAutoTaggingRequests.map((request) =>
                triggerAutoTagContent({
                    contentEntityId: jobRow.content_entity_id,
                    userId: request.user_id,
                    processingRequestId: request.id,
                }).catch((error) => {
                    this.deps.services.logger.error(
                        '[pdf-ingestion-runner] Auto-tag-content dispatch threw',
                        {
                            contentEntityId: jobRow.content_entity_id,
                            processingRequestId: request.id,
                            error,
                        },
                    )
                }),
            ),
        )

        this.deps.services.logger.info('[pdf-ingestion-runner] Job completed', {
            jobId,
            totalPages,
            pendingAutoTaggingRequests: pendingAutoTaggingRequests.length,
        })

        return {
            success: true,
            status: 'completed',
        }
    }

    async processPdfIngestionJob({
        triggerIndexContent = (input) =>
            this.triggerIndexContentBestEffort(input),
        triggerAutoTagContent = (input) =>
            this.triggerAutoTagContentBestEffort(input),
        jobId,
        pageJobMaxAttempts,
    }: {
        triggerIndexContent?: PdfIndexContentDispatch
        triggerAutoTagContent?: PdfAutoTagContentDispatch
        jobId: string
        pageJobMaxAttempts: number
    }): Promise<PdfIngestionStageResult> {
        return this.initializePdfIngestionJob({
            triggerIndexContent,
            triggerAutoTagContent,
            jobId,
            pageJobMaxAttempts,
        })
    }

    createPdfIngestionRunner({
        config,
    }: {
        config: PdfIngestionRunnerConfig
    }): PdfIngestionRunner {
        const service = this.deps.services.pdfIngestion
        let fallbackSweepTimer: ReturnType<typeof setInterval> | null = null
        let stopNotifications: (() => Promise<void>) | null = null
        let drainInFlight: Promise<PdfIngestionRunResult> | null = null
        let drainingJobId: string | undefined
        const runnerLogger = this.deps.services.logger

        const {
            claimBatchSize,
            staleInterval,
            pageStaleInterval,
            pageJobMaxAttempts,
            pageClaimBatchSize,
            notifyChannel,
            listenEnabled,
            fallbackSweepMs,
        } = config
        const triggerIndexContent: PdfIndexContentDispatch = (input) =>
            this.triggerIndexContentBestEffort(input)
        const triggerAutoTagContent: PdfAutoTagContentDispatch = (input) =>
            this.triggerAutoTagContentBestEffort(input)

        const runOnce = async (
            payload?: PdfIngestionRunPayload,
        ): Promise<PdfIngestionRunResult> => {
            const jobId = payload?.jobId?.trim()
            if (jobId) {
                this.deps.services.logger.info(
                    '[pdf-ingestion-runner] Single run requested',
                    { jobId },
                )
                const result = await this.processPdfIngestionJob({
                    triggerIndexContent,
                    triggerAutoTagContent,
                    jobId,
                    pageJobMaxAttempts,
                })
                const pageResult = await this.processPdfIngestionPageBatch({
                    triggerIndexContent,
                    triggerAutoTagContent,
                    pageStaleInterval,
                    pageJobMaxAttempts,
                    pageClaimBatchSize,
                    ingestionJobId: jobId,
                })
                return {
                    mode: 'single',
                    jobId,
                    result,
                    pageResult,
                }
            }

            const claimedRows =
                await this.deps.storage.pdfIngestion.claimIngestionJobs({
                    limit: Math.max(1, claimBatchSize),
                    staleAfter: staleInterval,
                })

            this.deps.services.logger.info(
                '[pdf-ingestion-runner] Run claim requested',
                { claimed: claimedRows?.length ?? 0 },
            )
            const results = []
            for (const row of claimedRows ?? []) {
                const result = await this.processPdfIngestionJob({
                    triggerIndexContent,
                    triggerAutoTagContent,
                    jobId: row.job_id,
                    pageJobMaxAttempts,
                })
                results.push({
                    jobId: row.job_id,
                    result,
                })
            }

            const pageResult = await this.processPdfIngestionPageBatch({
                triggerIndexContent,
                triggerAutoTagContent,
                pageStaleInterval,
                pageJobMaxAttempts,
                pageClaimBatchSize,
            })

            return {
                mode: 'claim',
                claimed: claimedRows?.length ?? 0,
                results,
                pageResult,
            }
        }

        const drain = async (params: {
            reason: string
            payload: PdfIngestionRunPayload
        }): Promise<PdfIngestionRunResult> => {
            const reason = params?.reason || 'unknown'
            const payload = params?.payload || {}

            // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- drainInFlight is cleared asynchronously when the in-flight drain settles
            while (drainInFlight) {
                if (reason === 'direct' && payload.jobId !== drainingJobId) {
                    await Promise.allSettled([drainInFlight])
                    continue
                }
                this.deps.services.logger.info(
                    '[pdf-ingestion-runner] Drain skipped because it is already running',
                    { reason },
                )
                return drainInFlight
            }

            const startedAt = Date.now()
            drainingJobId = payload.jobId
            drainInFlight = (async () => {
                try {
                    this.deps.services.logger.info(
                        '[pdf-ingestion-runner] Drain started',
                        { reason },
                    )
                    const result = await runOnce(payload)
                    this.deps.services.logger.info(
                        '[pdf-ingestion-runner] Drain succeeded',
                        { reason, durationMs: Date.now() - startedAt },
                    )
                    return result
                } catch (error) {
                    const normalizedError = normalizeError(error)
                    this.deps.services.logger.error(
                        '[pdf-ingestion-runner] Drain failed',
                        {
                            reason,
                            durationMs: Date.now() - startedAt,
                            error: normalizedError,
                        },
                    )
                    throw normalizedError
                } finally {
                    drainInFlight = null
                    drainingJobId = undefined
                }
            })()
            drainInFlight.catch(() => {
                // The same promise is returned to direct callers, but timer/listener
                // drains must never be able to crash the long-lived worker before
                // their caller-level catch is attached.
            })

            return drainInFlight
        }

        const run = async (
            payload?: PdfIngestionRunPayload,
        ): Promise<PdfIngestionRunResult> => {
            const jobId = payload?.jobId?.trim()
            if (jobId) {
                return drain({
                    reason: 'direct',
                    payload: {
                        jobId,
                    },
                })
            }

            return drain({
                reason: 'direct-claim',
                payload: {},
            })
        }

        const initializeSource = async (payload: PdfIngestionInitializeInput) =>
            this.initializePdfSource({
                triggerIndexContent,
                triggerAutoTagContent,
                payload,
                pageJobMaxAttempts,
            })

        const scheduleDrain = ({
            reason,
            payload,
        }: {
            reason: string
            payload: PdfIngestionRunPayload
        }) => {
            void drain({
                reason,
                payload,
            }).catch((error) => {
                this.deps.services.logger.error(
                    '[pdf-ingestion-runner] Background drain failed',
                    { reason, error },
                )
            })
        }

        const startFallbackSweep = () => {
            if (!Number.isFinite(fallbackSweepMs) || fallbackSweepMs <= 0) {
                return
            }
            fallbackSweepTimer = service.startInterval(() => {
                scheduleDrain({
                    reason: 'fallback-timer',
                    payload: {},
                })
            }, fallbackSweepMs)
            this.deps.services.logger.info(
                '[pdf-ingestion-runner] Fallback sweep enabled',
                { intervalMs: fallbackSweepMs },
            )
        }

        const startListen = async () => {
            if (!listenEnabled) {
                this.deps.services.logger.info(
                    '[pdf-ingestion-runner] LISTEN/NOTIFY disabled by environment',
                )
                return
            }

            try {
                stopNotifications = await service.startNotifications({
                    channel: notifyChannel,
                    onError: (error) => {
                        this.deps.services.logger.error(
                            '[pdf-ingestion-runner] LISTEN client error',
                            { error },
                        )
                    },
                    onEnd: () => {
                        this.deps.services.logger.warn(
                            '[pdf-ingestion-runner] LISTEN client ended',
                        )
                    },
                    onNotification: (payload) => {
                        this.deps.services.logger.info(
                            '[pdf-ingestion-runner] Notification received',
                            { channel: notifyChannel, payload },
                        )
                        scheduleDrain({
                            reason: 'notify',
                            payload: payload
                                ? {
                                      jobId: payload,
                                  }
                                : {},
                        })
                    },
                })
                this.deps.services.logger.info(
                    '[pdf-ingestion-runner] LISTEN subscribed',
                    { channel: notifyChannel },
                )
            } catch (error) {
                this.deps.services.logger.error(
                    '[pdf-ingestion-runner] Failed to start LISTEN/NOTIFY; falling back to timer-only sweeps',
                    { error },
                )
                if (stopNotifications) {
                    try {
                        await stopNotifications()
                    } catch {
                        // Ignore cleanup failure here.
                    }
                    stopNotifications = null
                }
            }
        }

        return {
            async start() {
                startFallbackSweep()
                await startListen()
                scheduleDrain({
                    reason: 'startup',
                    payload: {},
                })
            },
            async stop() {
                if (fallbackSweepTimer) {
                    service.stopInterval(fallbackSweepTimer)
                    fallbackSweepTimer = null
                }
                if (stopNotifications) {
                    try {
                        await stopNotifications()
                    } catch (error) {
                        runnerLogger.error(
                            '[pdf-ingestion-runner] Failed to close LISTEN client',
                            { error },
                        )
                    }
                    stopNotifications = null
                }
            },
            run,
            initializeSource,
        }
    }
}
