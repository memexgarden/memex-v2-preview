import { backendLogger } from '../../core/backend-logger'
import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { resolve } from 'node:path'
import { Client as PgClient } from 'pg'
import type { PdfContentEntity } from '@app/common/features/page-interactions/types'
import { PdfIngestionLogic } from '../../../features/pdf-ingestion/logic'
import { saveContentEntity } from '../../../features/page-interactions/functions/save-content-entity'
import type { PdfIngestionInitializeInput } from '../../../features/pdf-ingestion/services'
import { PdfDocumentRendererService } from '../../../features/pdf-ingestion/services/pdf-document-renderer-service'
import { PdfIngestionService } from '../../../features/pdf-ingestion/services/pdf-ingestion-service'
import { PdfIngestionStorage } from '../../../features/pdf-ingestion/storage'
import type { PdfIngestionRunnerConfig } from '../../../features/pdf-ingestion/types'
import { createBackendServices } from '../../../services'
import { createObjectStorageService } from '../../../services/object-storage'
import type { BackendDatabaseClient } from '../../../types/database'
import {
    createWorkerFunctionDeps,
    createWorkerDatabaseClient,
    getOptionalEnv,
    getRequiredEnv,
} from '../dependencies'
import {
    getWorkerPayload,
    isWorkerPayload,
    type BackgroundWorkerActivityReporter,
} from '../types'

function parsePositiveInt(
    value: string | undefined,
    defaultValue: number,
): number {
    const parsed = Number.parseInt(value ?? String(defaultValue), 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue
}

function createPdfIngestionService(
    logger: LoggerServiceInterface,
): PdfIngestionService {
    const apiKeyCandidates = [
        ['MEMEX_FUNCTIONS_API_KEY', getOptionalEnv('MEMEX_FUNCTIONS_API_KEY')],
        ['MEMEX_ANON_KEY', getOptionalEnv('MEMEX_ANON_KEY')],
        ['ANON_KEY', getOptionalEnv('ANON_KEY')],
        ['MEMEX_SERVICE_ROLE_KEY', getOptionalEnv('MEMEX_SERVICE_ROLE_KEY')],
    ]
    const selectedApiKey = apiKeyCandidates.find(([, value]) => value)
    const connectionString =
        getOptionalEnv('PDF_INGESTION_LISTEN_DATABASE_URL') ||
        getRequiredEnv('BACKGROUND_WORKER_DATABASE_URL')
    return new PdfIngestionService({
        logger,
        functionsBaseUrl: getOptionalEnv('MEMEX_API_URL'),
        functionsUrl: getOptionalEnv('MEMEX_FUNCTIONS_URL'),
        backgroundWorkerServiceToken: getRequiredEnv(
            'BACKGROUND_WORKER_SERVICE_TOKEN',
        ),
        functionsApiKey: selectedApiKey?.[1] ?? '',
        functionsApiKeySource: selectedApiKey?.[0] ?? 'none',
        indexTimeoutMs: parsePositiveInt(
            getOptionalEnv('PDF_INDEX_TRIGGER_TIMEOUT_MS'),
            15_000,
        ),
        autoTagTimeoutMs: parsePositiveInt(
            getOptionalEnv('PDF_AUTO_TAG_TRIGGER_TIMEOUT_MS') ||
                getOptionalEnv('PDF_INDEX_TRIGGER_TIMEOUT_MS'),
            15_000,
        ),
        fetchImpl: globalThis.fetch.bind(globalThis),
        createPgClient: () =>
            new PgClient({
                connectionString,
                application_name: 'memex-pdf-ingestion-listener',
            }),
    })
}

function createRunnerConfig(): PdfIngestionRunnerConfig {
    const staleInterval =
        process.env.PDF_INGESTION_RUNNER_STALE_INTERVAL ?? '20 minutes'
    return {
        claimBatchSize: Number.parseInt(
            process.env.PDF_INGESTION_RUNNER_CLAIM_BATCH_SIZE ?? '1',
            10,
        ),
        staleInterval,
        pageStaleInterval:
            process.env.PDF_INGESTION_PAGE_STALE_INTERVAL ?? staleInterval,
        pageJobMaxAttempts: Number.parseInt(
            process.env.PDF_INGESTION_PAGE_MAX_ATTEMPTS ?? '5',
            10,
        ),
        pageClaimBatchSize: Number.parseInt(
            process.env.PDF_INGESTION_PAGE_CLAIM_BATCH_SIZE ?? '40',
            10,
        ),
        notifyChannel:
            getOptionalEnv('PDF_INGESTION_NOTIFY_CHANNEL') ||
            'pdf_ingestion_pending',
        listenEnabled:
            getOptionalEnv('PDF_INGESTION_RUNNER_LISTEN_ENABLED') !== 'false',
        fallbackSweepMs: Number.parseInt(
            process.env.PDF_INGESTION_RUNNER_FALLBACK_SWEEP_MS ??
                process.env.PDF_INGESTION_RUNNER_POLL_MS ??
                '60000',
            10,
        ),
    }
}

function getRendererEntryPath(): string {
    return (
        getOptionalEnv('MEMEX_PDF_RENDERER_ENTRY_PATH') ||
        resolve(__dirname, '../pdf-document-renderer.ts')
    )
}

function createLogic(
    db: BackendDatabaseClient,
    childProcessEntryPath = getRendererEntryPath(),
    service = createPdfIngestionService(
        new ConsoleLoggerService({ minLevel: 'info' }),
    ),
): PdfIngestionLogic {
    const services = createBackendServices()
    return new PdfIngestionLogic({
        storage: {
            pdfIngestion: new PdfIngestionStorage(
                db,
                createObjectStorageService(),
            ),
        },
        services: {
            pdfIngestion: service,
            pdfDocumentRenderer: new PdfDocumentRendererService({
                logger: services.logger,
                childProcessEntryPath,
            }),
            openRouter: services.openRouter,
            logger: services.logger,
            safeOutboundRequests: services.safeOutboundRequests,
        },
        sourceFetchTimeoutMs: parsePositiveInt(
            getOptionalEnv('PDF_SOURCE_FETCH_TIMEOUT_MS'),
            60_000,
        ),
        sourceStorageBucket:
            getOptionalEnv('PDF_SOURCE_STORAGE_BUCKET') || 'pdf-assets',
        openRouterHeaders: {
            ...(getOptionalEnv('OPENROUTER_HTTP_REFERER')
                ? { 'HTTP-Referer': getOptionalEnv('OPENROUTER_HTTP_REFERER') }
                : {}),
            ...(getOptionalEnv('OPENROUTER_X_TITLE')
                ? { 'X-Title': getOptionalEnv('OPENROUTER_X_TITLE') }
                : {}),
        },
        saveContentEntityDeps: createWorkerFunctionDeps({
            db,
            requestUrl: 'http://localhost/background-workers/pdf-ingestion',
        }),
        saveContentEntityFn: saveContentEntity,
    })
}

function isPdfMetadata(value: unknown): value is Partial<PdfContentEntity> {
    if (!isWorkerPayload(value)) return false
    for (const key of [
        'id',
        'user_id',
        'external_id',
        'title',
        'keywords',
        'abstract',
        'image_url',
        'url',
        'canonical_fingerprint',
    ] as const) {
        if (value[key] !== undefined && typeof value[key] !== 'string')
            return false
    }
    for (const key of [
        'created_at',
        'updated_at',
        'published_at',
        'page_count',
    ] as const) {
        if (value[key] !== undefined && typeof value[key] !== 'number')
            return false
    }
    for (const key of [
        'tag_ids',
        'reference_content_ids',
        'authors',
        'source_urls',
    ] as const) {
        const entry = value[key]
        if (
            entry !== undefined &&
            (!Array.isArray(entry) ||
                !entry.every((item) => typeof item === 'string'))
        )
            return false
    }
    if (value.type !== undefined && value.type !== 'pdf') return false
    if (
        value.abstract_source !== undefined &&
        value.abstract_source !== 'explicit' &&
        value.abstract_source !== 'generated'
    )
        return false
    if (
        value.tag_ratings !== undefined &&
        (!isWorkerPayload(value.tag_ratings) ||
            !Object.values(value.tag_ratings).every(
                (rating) => rating === null || typeof rating === 'number',
            ))
    )
        return false
    return true
}

function normalizeInitializeInput(
    payload: unknown,
): PdfIngestionInitializeInput {
    if (
        !isWorkerPayload(payload) ||
        typeof payload.userId !== 'string' ||
        !payload.userId.trim()
    ) {
        throw new Error('PDF initialization userId is required')
    }
    const input: PdfIngestionInitializeInput = { userId: payload.userId }
    if (payload.sourceUrl !== undefined) {
        if (typeof payload.sourceUrl !== 'string')
            throw new Error('PDF sourceUrl must be a string')
        input.sourceUrl = payload.sourceUrl
    }
    if (payload.sourceStorage !== undefined) {
        const source = payload.sourceStorage
        if (!isWorkerPayload(source) || typeof source.storagePath !== 'string')
            throw new Error('PDF source storagePath is required')
        if (source.bucket !== undefined && source.bucket !== 'pdf-assets')
            throw new Error('PDF source bucket must be pdf-assets')
        input.sourceStorage = {
            storagePath: source.storagePath,
            ...(source.bucket === 'pdf-assets'
                ? { bucket: source.bucket }
                : {}),
        }
        for (const key of ['sourceFileName', 'temporaryUploadId'] as const) {
            if (source[key] !== undefined && typeof source[key] !== 'string')
                throw new Error(`PDF source ${key} must be a string`)
            if (typeof source[key] === 'string')
                input.sourceStorage[key] = source[key]
        }
    }
    if (payload.metadata !== undefined) {
        if (!isPdfMetadata(payload.metadata))
            throw new Error('PDF metadata must be a valid PDF content entity')
        input.metadata = payload.metadata
    }
    if (payload.processingRequestId !== undefined) {
        if (typeof payload.processingRequestId !== 'string')
            throw new Error('PDF processingRequestId must be a string')
        input.processingRequestId = payload.processingRequestId
    }
    if (payload.maxBillablePages !== undefined) {
        if (
            typeof payload.maxBillablePages !== 'number' ||
            !Number.isFinite(payload.maxBillablePages)
        )
            throw new Error('PDF maxBillablePages must be a number')
        input.maxBillablePages = payload.maxBillablePages
    }
    return input
}

export function createPdfIngestionRunner({
    activity,
    db = createWorkerDatabaseClient(),
    childProcessEntryPath = getRendererEntryPath(),
}: {
    activity?: BackgroundWorkerActivityReporter
    db?: BackendDatabaseClient
    childProcessEntryPath?: string
} = {}) {
    const config = createRunnerConfig()
    const service = createPdfIngestionService(
        new ConsoleLoggerService({ minLevel: 'info' }),
    )
    const logic = createLogic(db, childProcessEntryPath, service)

    if (!activity) {
        const runner = logic.createRunner(config)
        return {
            start: () => runner.start(),
            stop: () => runner.stop(),
            async run(payload: unknown = {}) {
                const input = getWorkerPayload(payload)
                if (
                    input.jobId !== undefined &&
                    typeof input.jobId !== 'string'
                )
                    throw new Error('PDF ingestion jobId must be a string')
                return runner.run(
                    typeof input.jobId === 'string'
                        ? { jobId: input.jobId }
                        : {},
                )
            },
            initializeSource: (payload: unknown) =>
                runner.initializeSource(normalizeInitializeInput(payload)),
        }
    }

    const runner = logic.createRunner({
        ...config,
        listenEnabled: false,
        fallbackSweepMs: 0,
    })

    let fallbackSweepTimer: ReturnType<typeof setInterval> | null = null
    let stopNotifications: (() => Promise<void>) | null = null
    let activeDrain: Promise<unknown> | null = null
    let drainRequested = false
    let stopping = false

    const runTrackedDrain = async (
        reason: string,
        payload: { jobId?: string },
    ) => {
        const finishCheck = activity.beginWorkCheck('pdf-ingestion')
        let didWork = false
        let hasPendingWork = false
        try {
            const result = await runner.run(payload)
            const claimedJobs = result.mode === 'single' ? 1 : result.claimed
            const claimedPages = result.pageResult?.claimedCount ?? 0
            if (claimedJobs > 0 || claimedPages > 0) {
                didWork = true
            }
            if (
                (result.mode === 'claim' &&
                    result.claimed >= config.claimBatchSize) ||
                claimedPages >= config.pageClaimBatchSize
            ) {
                hasPendingWork = true
            }
            return result
        } catch (error) {
            backendLogger.error(
                '[pdf-ingestion-runner] background drain failed',
                { reason, error },
            )
            throw error
        } finally {
            activeDrain = null
            const shouldReschedule =
                !stopping && (drainRequested || hasPendingWork)
            finishCheck({
                didWork,
                hasPendingWork: shouldReschedule,
            })
            if (shouldReschedule) {
                drainRequested = false
                scheduleDrain('follow-up', {})
            }
        }
    }

    const scheduleDrain = (reason: string, payload: { jobId?: string }) => {
        if (stopping) {
            return
        }
        if (activeDrain) {
            drainRequested = true
            return
        }
        const promise = runTrackedDrain(reason, payload)
        activeDrain = promise
        void promise.catch(() => {})
    }

    return {
        async start() {
            stopping = false
            if (
                Number.isFinite(config.fallbackSweepMs) &&
                config.fallbackSweepMs > 0
            ) {
                fallbackSweepTimer = service.startInterval(() => {
                    scheduleDrain('fallback-timer', {})
                }, config.fallbackSweepMs)
                backendLogger.info(
                    '[pdf-ingestion-runner] fallback sweep enabled',
                    { intervalMs: config.fallbackSweepMs },
                )
            }

            if (config.listenEnabled) {
                try {
                    stopNotifications = await service.startNotifications({
                        channel: config.notifyChannel,
                        onError: (error) => {
                            backendLogger.error(
                                '[pdf-ingestion-runner] listen client error',
                                { error },
                            )
                        },
                        onEnd: () => {
                            if (!stopping) {
                                backendLogger.warn(
                                    '[pdf-ingestion-runner] listen client ended',
                                )
                            }
                        },
                        onNotification: (payload) => {
                            backendLogger.info(
                                '[pdf-ingestion-runner] notify received',
                                {
                                    channel: config.notifyChannel,
                                    jobId: payload,
                                },
                            )
                            scheduleDrain(
                                'notify',
                                payload ? { jobId: payload } : {},
                            )
                        },
                    })
                    backendLogger.info(
                        '[pdf-ingestion-runner] LISTEN subscribed',
                        { channel: config.notifyChannel },
                    )
                } catch (error) {
                    backendLogger.error(
                        '[pdf-ingestion-runner] failed to start LISTEN/NOTIFY; falling back to timer-only sweeps',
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
            } else {
                backendLogger.info(
                    '[pdf-ingestion-runner] LISTEN/NOTIFY disabled by env',
                )
            }

            scheduleDrain('startup', {})
        },
        async stop() {
            stopping = true
            drainRequested = false
            if (fallbackSweepTimer) {
                service.stopInterval(fallbackSweepTimer)
                fallbackSweepTimer = null
            }
            if (stopNotifications) {
                try {
                    await stopNotifications()
                } catch (error) {
                    backendLogger.error(
                        '[pdf-ingestion-runner] failed to close listen client',
                        { error },
                    )
                }
                stopNotifications = null
            }
            await Promise.allSettled([activeDrain])
        },
        async run(payload: unknown = {}) {
            const input = getWorkerPayload(payload)
            if (input.jobId !== undefined && typeof input.jobId !== 'string')
                throw new Error('PDF ingestion jobId must be a string')
            return runTrackedDrain(
                'direct',
                typeof input.jobId === 'string' ? { jobId: input.jobId } : {},
            )
        },
        initializeSource: (payload: unknown) =>
            runner.initializeSource(normalizeInitializeInput(payload)),
    }
}

export async function initializePdfIngestionJob({
    db,
    ...input
}: Parameters<PdfIngestionLogic['initializePdfIngestionJob']>[0] & {
    db: BackendDatabaseClient
}) {
    return createLogic(db).initializePdfIngestionJob(input)
}

export async function processPdfIngestionPageBatch({
    db,
    ...input
}: Parameters<PdfIngestionLogic['processPdfIngestionPageBatch']>[0] & {
    db: BackendDatabaseClient
}) {
    return createLogic(db).processPdfIngestionPageBatch(input)
}

export async function finalizePdfIngestionJob({
    db,
    ...input
}: Parameters<PdfIngestionLogic['finalizePdfIngestionJob']>[0] & {
    db: BackendDatabaseClient
}) {
    return createLogic(db).finalizePdfIngestionJob(input)
}
