import { createHash, randomBytes, randomUUID } from 'node:crypto'

import type {
    ContentEntity,
    PdfContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'

import { invokeDirectFunction } from '../../functions/direct-invoke'
import { isRegisteredUnaryFunctionName } from '../../functions/registry'
import type { FunctionHandlerDeps } from '../../functions/types'
import { createBackendWorkflows } from '../../functions/workflows'
import { createBackendServices } from '../../services'
import { createObjectStorageService } from '../../services/object-storage'
import { createAdminDatabaseClient } from '../../setup/database-client'
import { createBackendStorage } from '../../storage'
import type { BackendContext } from '../../types'
import type { BackendDatabaseClient } from '../../types/database'
import { getEnv } from '../../utils/env'
import {
    BackendSentryService,
    type BackendSentryServiceInterface,
} from '../error-handling/services/sentry'
import {
    saveContentEntity,
    saveContentEntityWithProcessingRequest,
} from '../page-interactions/functions/save-content-entity'
import {
    ContentProcessingPendingError,
    createContentProcessingRequest,
    markContentProcessingStageRunning,
    waitForContentProcessingStage,
} from '../content-processing/logic/processing-requests'
import { withForcedRetryProcessing } from '../page-interactions/utils/with-forced-retry-processing'
import { assertQueuedSaveContentPayload } from '../page-interactions/utils/assert-queued-save-content-payload'
import { resumeContentIndexing } from '../search/logic/index-content'
import { toCommonJson } from '../core/utils/to-common-json'
import { getLinkedInPostSaveData } from '../linkedIn/functions/get-linkedin-post-data'
import { getReturnedContentEntityId } from '../page-interactions/utils/get-returned-content-entity-id'
import { fetchPublicWebPageContent } from '../page-interactions/utils/fetch-public-url-content'
import { mapWithConcurrency } from '../core/utils/map-with-concurrency'
import {
    MEMEX_V1_CONTENT_MIGRATION_ITEM_SOURCE,
    SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY,
    type SaveContentInput,
    type SaveContentItemInput,
    type SaveContentUrlInput,
} from '../page-interactions/utils/save-content-entity-shared'
import type {
    MemexV1AnnotationImage,
    MemexV1ProjectedContent,
    MemexV1ProjectedAnnotation,
    MemexV1Projection,
} from './contracts'
import { normalizeMemexV1ContentUrlForSave } from './normalize-content-url-for-save'
import { projectMemexV1Snapshot } from './projection'
import {
    annotationTextBeforeRelationships,
    removeUnavailableAnnotationImageReferences,
} from './annotation-images'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { uploadImage } from '../images/functions/upload-image'
import {
    createFirebaseIdToken,
    createServiceAccountAccessToken,
    MemexV1FirestoreSource,
    parseMemexV1ServiceAccount,
} from './source'
import { MEMEX_V1_FIREBASE_PROJECT_ID } from './contracts'
import {
    MemexV1MigrationProgressStorage,
    type MigrationProcessingCheckpoint,
    type MigrationProcessingRequestProgress,
    type MigrationProcessingRequestSeed,
} from './storage/progress'

type MigrationRun = {
    id: string
    legacy_firebase_uid: string
    destination_user_id: string
    consecutive_failures: number
    status: string
    stage?: string
    lease_owner: string | null
    lease_expires_at: string | null
    started_at?: string | null
}

class MigrationLeaseLostError extends Error {
    constructor() {
        super('Migration paused or worker lease lost; no more items will start')
    }
}

export type MemexV1WorkerResult = {
    claimed: number
    advanced: number
    failed: number
}

export type MemexV1AnnotationRepairResult = {
    projected: number
    repaired: number
    deletedEmpty: number
    notYetImported: number
    retries: number
    dryRun: boolean
    images: number
    screenshotSelectors: number
    missingParents: number
}

export type MemexV1MissingAnnotationParentRepairResult = {
    runId: string
    dryRun: boolean
    targetAnnotations: number
    uniqueParentContentItems: number
    parentContentAlreadyAvailable: number
    parentContentToImport: number
    parentContentImported: number
    parentContentFailed: number
    parentContentPending: number
    annotationsRetried: number
    annotationsSucceeded: number
    annotationsFailed: number
    annotationsPending: number
    annotationsBlockedByParent: number
    contentTypes: Record<string, number>
    planHash: string
}

export type MemexV1FailedContentRetryResult = {
    runId: string
    dryRun: boolean
    recordedFailures: number
    retryableContent: number
    skippedNonContentFailures: number
    succeeded: number
    failed: number
    verifiedLibraryRows: number
    contentTypes: Record<string, number>
    remainingFailureMessages: Record<string, number>
    items?: Array<{
        contentId: string
        sourceContentType: string
        contentType: string
        url: string
        previousFailure: string
    }>
}

export type MemexV1FocusedContentResult = {
    runId: string
    requestedLimit: number
    excludedPreviouslyAttempted: number
    selected: number
    selectedPreviouslyFailed: number
    succeeded: number
    failed: number
    elapsedMilliseconds: number
    contentTypes: Record<string, number>
    failures: Array<{
        contentId: string
        url: string
        message: string
    }>
}

export type MemexV1StoredPdfMigrationResult = {
    runId: string
    dryRun: boolean
    projected: number
    selected: number
    succeeded: number
    failed: number
    failures: Array<{
        contentId: string
        uploadId: string
        message: string
    }>
}

export type MemexV1SampleMigrationResult = {
    availableContentTypes: string[]
    importedContent: Array<{
        sourceContentType: string
        contentType: string
        sourceId: string
        contentId: string
        libraryId: string
        url: string
        legacyCreatedAt: string
        storedCreatedAt: string
        libraryCreatedAt: string
        title: string | null
        previewImageUrl: string | null
        expectedPreviewImageUrl: string | null
        processingStatus: string | null
        importedTagCount: number
    }>
    failedContent: Array<{
        sourceContentType: string
        contentType: string
        sourceId: string
        url: string
        message: string
    }>
    importedTagCount: number
    annotation: {
        sourceId: string
        annotationId: string
        selectorId: string | null
        parentContentId: string
        hasComment: boolean
        hasHighlight: boolean
        annotationHasReferenceBlock: boolean
        annotationContainsRawHtml: boolean
        selectorHasFormattedContent: boolean
        annotationReferencesSelector: boolean
        selectorReferencesParent: boolean
    } | null
    annotationFailure: string | null
}

type AnnotationPersistenceFailure = {
    annotationId: string
    message: string
}

const MEMEX_V1_CONTENT_CONCURRENCY = 200
const MEMEX_V1_DATABASE_WRITE_CONCURRENCY = 20

class ConcurrencyLimiter {
    private activeCount = 0
    private readonly queue: Array<() => void> = []

    constructor(private readonly maxConcurrency: number) {}

    async run<T>(operation: () => Promise<T>): Promise<T> {
        if (this.activeCount >= this.maxConcurrency) {
            await new Promise<void>((resolve) => this.queue.push(resolve))
        } else {
            this.activeCount += 1
        }
        try {
            return await operation()
        } finally {
            const next = this.queue.shift()
            if (next) {
                next()
            } else {
                this.activeCount -= 1
            }
        }
    }
}

function createDatabaseWriteLimitedFetch(): typeof globalThis.fetch {
    const limiter = new ConcurrencyLimiter(MEMEX_V1_DATABASE_WRITE_CONCURRENCY)
    return async (input, init) => {
        const request = input instanceof Request ? input : null
        const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
        const url = request?.url ?? input.toString()
        const isPostgrestWrite =
            url.includes('/api/v1/rest/') &&
            method !== 'GET' &&
            method !== 'HEAD'
        const execute = () => globalThis.fetch(input, init)
        return isPostgrestWrite ? limiter.run(execute) : execute()
    }
}

function chunks<T>(items: T[], size = 250): T[][] {
    const result: T[][] = []
    for (let index = 0; index < items.length; index += size) {
        result.push(items.slice(index, index + size))
    }
    return result
}

function earliestContentItems(
    items: MemexV1Projection['content'],
): MemexV1Projection['content'] {
    const byContentId = new Map<string, (typeof items)[number]>()
    for (const item of items) {
        const existing = byContentId.get(item.contentId)
        if (
            !existing ||
            Date.parse(item.sourceCreatedAt) <
                Date.parse(existing.sourceCreatedAt)
        ) {
            byContentId.set(item.contentId, item)
        }
    }
    return [...byContentId.values()].sort(
        (left, right) =>
            Date.parse(left.sourceCreatedAt) -
                Date.parse(right.sourceCreatedAt) ||
            left.contentId.localeCompare(right.contentId),
    )
}

function orderedMigrationRequestId(timestamp: number): string {
    const bytes = randomBytes(16)
    bytes.writeUIntBE(timestamp, 0, 6)
    bytes[6] = (bytes[6] & 0x0f) | 0x70
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = bytes.toString('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function retryDelayMilliseconds(failureCount: number): number {
    return Math.min(15 * 60_000, 30_000 * 2 ** Math.max(0, failureCount - 1))
}

function getMigrationErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim()) {
        return error.message
    }
    if (error && typeof error === 'object') {
        const candidate = error as Record<string, unknown>
        const details = [
            candidate.message,
            candidate.details,
            candidate.hint,
            candidate.code,
        ].filter(
            (value): value is string =>
                typeof value === 'string' && value.trim().length > 0,
        )
        if (details.length > 0) {
            return [...new Set(details)].join(' | ')
        }
    }
    if (typeof error === 'string' && error.trim()) {
        return error
    }
    return 'Unknown V1 migration failure'
}

async function convertSvgAnnotationImageToWebp(asset: {
    bytes: Uint8Array
    contentType: string
}): Promise<{ bytes: Uint8Array; contentType: string }> {
    const serviceUrl = getEnv('MEDIA_TRANSCRIPTION_WORKER_URL')
    const serviceToken = getEnv('MEDIA_TRANSCRIPTION_SERVICE_TOKEN')
    if (!serviceUrl || !serviceToken) {
        throw new Error(
            'SVG annotation migration requires the configured media transcription worker',
        )
    }
    const response = await fetch(
        new URL('/convert-image-to-webp', serviceUrl),
        {
            method: 'POST',
            headers: {
                authorization: `Bearer ${serviceToken}`,
                'content-type': asset.contentType,
            },
            body: new Uint8Array(asset.bytes),
            signal: AbortSignal.timeout(60_000),
        },
    )
    if (!response.ok) {
        throw new Error(
            `SVG annotation image conversion failed (status ${response.status})`,
        )
    }
    return {
        bytes: new Uint8Array(await response.arrayBuffer()),
        contentType: 'image/webp',
    }
}

function isRetryableSaveDatabaseError(error: unknown): boolean {
    let current: unknown = error
    const seen = new Set<unknown>()

    while (current && !seen.has(current)) {
        seen.add(current)
        if (typeof current === 'string') {
            const message = current.toLowerCase()
            return (
                message.includes('lock timeout') ||
                message.includes('could not obtain lock') ||
                message.includes(
                    'canceling statement due to statement timeout',
                ) ||
                message.includes(
                    'could not query the database for the schema cache',
                )
            )
        }
        if (typeof current !== 'object') return false
        const candidate = current as {
            code?: unknown
            message?: unknown
            details?: unknown
            hint?: unknown
            cause?: unknown
        }
        const message = [candidate.message, candidate.details, candidate.hint]
            .filter((value): value is string => typeof value === 'string')
            .join(' ')
            .toLowerCase()
        if (
            candidate.code === '55P03' ||
            (candidate.code === '57014' &&
                message.includes('statement timeout'))
        ) {
            return true
        }
        if (
            message.includes('lock timeout') ||
            message.includes('could not obtain lock') ||
            message.includes('canceling statement due to statement timeout') ||
            message.includes(
                'could not query the database for the schema cache',
            )
        ) {
            return true
        }
        current = candidate.cause
    }

    return false
}

function saveLockRetryDelayMilliseconds(attempt: number): number {
    const baseDelayMs = Math.min(4_000, 250 * 2 ** Math.max(0, attempt - 1))
    return baseDelayMs + Math.floor(Math.random() * baseDelayMs)
}

async function wait(delayMs: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
}

function containsNodeType(value: unknown, type: string): boolean {
    if (!value || typeof value !== 'object') return false
    if (!Array.isArray(value) && 'type' in value && value.type === type) {
        return true
    }
    return Object.values(value).some((child) => containsNodeType(child, type))
}

export class MemexV1MigrationWorkerService {
    private completedContent = new Map<string, string>()
    private completedAnnotations = new Set<string>()
    private itemFailures = new Map<string, string>()
    private requests = new Map<string, MigrationProcessingRequestProgress>()
    private pendingCheckpoints = new Map<
        string,
        MigrationProcessingCheckpoint
    >()
    private activeLease: { runId: string; workerId: string } | null = null
    private leaseError: unknown = null

    private get progressStorage(): MemexV1MigrationProgressStorage {
        return new MemexV1MigrationProgressStorage(this.db)
    }

    private checkpointItem(
        itemId: string,
        error: string | null,
        resolvedContentId?: string,
    ): void {
        const request = this.requests.get(itemId)
        if (!request) return
        this.pendingCheckpoints.set(request.id, {
            id: request.id,
            completedAt: error ? null : new Date().toISOString(),
            error,
            resolvedContentId,
        })
    }

    private recordItemFailure(
        run: MigrationRun,
        itemId: string,
        error: unknown,
    ): void {
        const message = getMigrationErrorMessage(error)
        this.itemFailures.set(itemId, message.slice(0, 500))
        this.checkpointItem(itemId, message.slice(0, 500))
        this.backendSentry.captureException(
            error instanceof Error ? error : new Error(message),
            {
                context: 'memex-v1-migration.item',
                extras: {
                    runId: run.id,
                    itemId,
                    destinationUserId: run.destination_user_id,
                },
            },
        )
    }

    private async persistProgress(runId: string): Promise<void> {
        const checkpoints = [...this.pendingCheckpoints.values()]
        if (!checkpoints.length) return
        await this.progressStorage.checkpointRequests(
            runId,
            checkpoints,
            this.activeLease?.workerId,
        )
        for (const checkpoint of checkpoints) {
            if (this.pendingCheckpoints.get(checkpoint.id) === checkpoint) {
                this.pendingCheckpoints.delete(checkpoint.id)
            }
        }
    }

    private async loadProgress(runId: string): Promise<void> {
        this.completedContent = new Map()
        this.completedAnnotations = new Set()
        this.itemFailures = new Map()
        this.pendingCheckpoints.clear()
        await this.loadRequests(runId)
        for (const [itemId, request] of this.requests) {
            const result = request.result_payload
            const resolvedId =
                result &&
                typeof result === 'object' &&
                !Array.isArray(result) &&
                typeof result.resolvedContentId === 'string'
                    ? result.resolvedContentId
                    : request.content_entity_id
            // The pipeline may have finished after a pause, before its migration checkpoint.
            const completed =
                !request.migration_error &&
                request.overall_status !== 'failed' &&
                (request.migration_completed_at ||
                    (request.migration_item_kind === 'content' &&
                        request.overall_status === 'completed'))
            if (
                completed &&
                resolvedId &&
                request.migration_item_kind === 'content'
            ) {
                this.completedContent.set(itemId, resolvedId)
            } else if (
                completed &&
                request.migration_item_kind === 'annotation'
            ) {
                this.completedAnnotations.add(itemId)
            } else if (
                request.migration_error ||
                request.overall_status === 'failed'
            ) {
                this.itemFailures.set(
                    itemId,
                    request.migration_error ??
                        request.last_error_message ??
                        'Content processing failed',
                )
            }
        }
    }

    private async loadRequests(runId: string): Promise<void> {
        this.requests.clear()
        const rows = await this.progressStorage.listRequests(runId)
        for (const row of rows.sort(
            (a, b) =>
                a.created_at.localeCompare(b.created_at) ||
                a.id.localeCompare(b.id),
        )) {
            if (row.migration_item_id)
                this.requests.set(row.migration_item_id, row)
        }
    }

    private async saveMigrationItem(params: {
        run: MigrationRun
        itemId: string
        kind: 'content' | 'annotation' | 'image'
        payload: SaveContentItemInput
        deps: FunctionHandlerDeps
        durable: boolean
        reprocess?: boolean
        waitForExistingProcessing?: boolean
    }): Promise<string> {
        if (this.leaseError) throw this.leaseError
        if (!params.durable) {
            const result = await saveContentEntity(
                params.payload,
                params.deps,
                {
                    source: 'memex-v1-migration',
                },
            )
            const id = getReturnedContentEntityId(result.entity)
            if (!id)
                throw new Error(
                    `Canonical save returned no content ID for ${params.itemId}`,
                )
            return id
        }
        let request = this.requests.get(params.itemId)
        if (!request)
            throw new Error(
                `Missing durable migration request for ${params.itemId}`,
            )
        if (
            !params.reprocess &&
            request.overall_status === 'completed' &&
            request.content_entity_id
        ) {
            return request.content_entity_id
        }
        if (
            !params.reprocess &&
            params.waitForExistingProcessing !== false &&
            request.overall_status === 'running' &&
            request.fetch_status === 'completed' &&
            request.indexing_status !== 'failed'
        ) {
            await resumeContentIndexing({
                deps: params.deps,
                processingRequestId: request.id,
            })
            await waitForContentProcessingStage({
                deps: params.deps,
                requestId: request.id,
                stage: 'indexing',
                // Already-dispatched work must not occupy an import slot while
                // waiting. The next durable pass observes its latest status.
                timeoutMs: 0,
            })
            const finished =
                await params.deps.storage.contentProcessing.loadRequest(
                    request.id,
                )
            if (
                finished?.content_entity_id &&
                (finished.indexing_status === 'completed' ||
                    finished.indexing_status === 'skipped')
            ) {
                return finished.content_entity_id
            }
        }
        if (
            this.activeLease &&
            !(await this.progressStorage.hasActiveLease(
                params.run.id,
                this.activeLease.workerId,
            ))
        ) {
            this.leaseError = new MigrationLeaseLostError()
            throw this.leaseError
        }
        let payload = params.payload
        if (
            request.overall_status !== 'queued' ||
            Boolean(request.migration_error)
        ) {
            // Preserve each failed/interrupted attempt; the normal save flow owns replay.
            payload = withForcedRetryProcessing(payload)
            const replay = await createContentProcessingRequest({
                deps: params.deps,
                payload,
                parentRequestId: request.id,
                source: 'memex-v1-migration',
                migration: {
                    runId: params.run.id,
                    itemId: params.itemId,
                    itemKind: params.kind,
                },
            })
            request = {
                ...request,
                id: replay.id,
                parent_request_id: request.id,
                overall_status: 'running',
                migration_completed_at: null,
                migration_error: null,
            }
            this.requests.set(params.itemId, request)
        } else {
            if (params.kind === 'annotation') {
                await params.deps.storage.contentProcessing.updateRequest(
                    request.id,
                    {
                        original_payload: toCommonJson(params.payload),
                    },
                )
            }
            await markContentProcessingStageRunning({
                deps: params.deps,
                requestId: request.id,
                stage: 'fetch',
            })
            request.overall_status = 'running'
        }
        const result = await saveContentEntityWithProcessingRequest({
            payload,
            deps: params.deps,
            processingRequestId: request.id,
        })
        const id = getReturnedContentEntityId(result.entity)
        if (!id)
            throw new Error(
                `Canonical save returned no content ID for ${params.itemId}`,
            )
        return id
    }
    private readonly db: BackendDatabaseClient
    private readonly source: MemexV1FirestoreSource
    private readonly backendSentry: BackendSentryServiceInterface
    private readonly backendContext: BackendContext

    constructor(options: {
        db?: BackendDatabaseClient
        pdfSourceStorageBucket: string
        serviceAccountJson: string
        v1FirebaseApiKey?: string
        v1PdfStorageWorkerUrl?: string
        backendSentry?: BackendSentryServiceInterface
    }) {
        const databaseWriteLimitedFetch = createDatabaseWriteLimitedFetch()
        this.db =
            options.db ??
            createAdminDatabaseClient({ fetch: databaseWriteLimitedFetch })
        const serviceAccount = parseMemexV1ServiceAccount(
            options.serviceAccountJson,
        )
        this.source = new MemexV1FirestoreSource({
            projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
            getAccessToken: () =>
                createServiceAccountAccessToken(serviceAccount),
            getFirebaseIdToken: (legacyFirebaseUid) =>
                createFirebaseIdToken({
                    serviceAccount,
                    apiKey:
                        options.v1FirebaseApiKey ??
                        getEnv('V1_FIREBASE_API_KEY'),
                    legacyFirebaseUid,
                }),
            pdfStorageWorkerUrl:
                options.v1PdfStorageWorkerUrl ??
                getEnv('V1_PDF_STORAGE_WORKER_URL'),
        })
        const getServerTimestamp = () => Date.now()
        const services = createBackendServices({
            db: this.db,
            memexV1Source: this.source,
        })
        const storage = createBackendStorage({
            initDb: () => {
                throw new Error(
                    'Direct database access is no longer supported. Use the database client instead.',
                )
            },
            db: this.db,
            objectStorage: createObjectStorageService(),
            getServerTimestamp,
        })
        this.backendContext = {
            db: this.db,
            services,
            storage,
            getServerTimestamp,
            ...createBackendWorkflows({
                pdfSourceStorageBucket: options.pdfSourceStorageBucket,
                db: this.db,
                storage,
                services,
                getServerTimestamp,
            }),
        }
        this.backendSentry =
            options.backendSentry ??
            new BackendSentryService({
                dsn: getEnv('SENTRY_DSN'),
                isEnabled: () =>
                    Boolean(getEnv('SENTRY_DSN')) &&
                    process.env.NODE_ENV !== 'test',
                getEnvironment: () => process.env.NODE_ENV || 'production',
            })
    }

    private createFunctionDeps(userId: string): FunctionHandlerDeps {
        const request = new Request(
            'https://migration-worker.internal/save-content-entity',
        )
        const buildDeps = (
            resolvedUserId: string | null,
        ): FunctionHandlerDeps => {
            const deps: FunctionHandlerDeps = {
                ...this.backendContext,
                request,
                userId: resolvedUserId,
                isServiceRequest: true,
                getApiUrl: () => getEnv('MEMEX_API_URL'),
                backgroundTaskTracker: {
                    track: ({
                        functionName,
                        promise,
                        contextLabel,
                        payload,
                    }) => {
                        void promise.catch((error: unknown) => {
                            this.backendContext.services.logger.error(
                                '[user-data-migration-worker] background task failed',
                                { functionName, contextLabel, error },
                            )
                            this.backendSentry.captureException(error, {
                                context: 'memex-v1-migration.background-task',
                                extras: {
                                    functionName,
                                    contextLabel,
                                    destinationUserId: resolvedUserId,
                                    ...payload,
                                },
                            })
                        })
                    },
                },
            }
            deps.invokeRegisteredFunction = async (
                name,
                input,
                invokeOptions,
            ) => {
                if (!isRegisteredUnaryFunctionName(name)) {
                    throw new Error(`Function "${name}" is not registered`)
                }
                return invokeDirectFunction(
                    name,
                    input as never,
                    buildDeps(invokeOptions?.userId ?? resolvedUserId),
                )
            }
            return deps
        }

        return buildDeps(userId)
    }

    private async updateRun(
        runId: string,
        values: Record<string, unknown>,
    ): Promise<void> {
        if (this.leaseError) throw this.leaseError
        let query = this.db
            .from('user_data_migration_runs')
            .update(values)
            .eq('id', runId)
        if (this.activeLease?.runId === runId) {
            query = query
                .eq('lease_owner', this.activeLease.workerId)
                .gt('lease_expires_at', new Date().toISOString())
                .neq('stage', 'paused')
        }
        const { data, error } = await query.select('id').maybeSingle()
        if (error) throw error
        if (!data) throw new MigrationLeaseLostError()
    }

    private async renewLease(
        runId: string,
        workerId: string | null,
    ): Promise<void> {
        if (!workerId) return
        if (this.leaseError) throw this.leaseError
        const { data, error } = await this.db
            .from('user_data_migration_runs')
            .update({
                lease_expires_at: new Date(
                    Date.now() + 10 * 60_000,
                ).toISOString(),
            })
            .eq('id', runId)
            .eq('lease_owner', workerId)
            .gt('lease_expires_at', new Date().toISOString())
            .neq('stage', 'paused')
            .select('id')
            .maybeSingle()
        if (error) throw error
        if (!data) {
            this.leaseError = new MigrationLeaseLostError()
            throw this.leaseError
        }
    }

    private contentPayloadForItem(
        item: MemexV1ProjectedContent,
    ): SaveContentItemInput {
        const migrationSource = {
            project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
            collection: 'personalContentMetadata',
            source_id: item.sourceId,
            source_created_at: item.sourceCreatedAt,
            source_updated_at: item.sourceUpdatedAt,
            source_content_type: item.sourceContentType,
            content_type: item.contentType,
            external_id: item.externalId,
            content_id: item.contentId,
            library_id: item.libraryId,
        }
        if (item.pdfSourceUploadId) {
            const data: Partial<PdfContentEntity> & {
                migration_source: typeof migrationSource
            } = {
                id: item.contentId,
                type: 'pdf',
                external_id: item.externalId,
                canonical_fingerprint: item.externalId,
                url: item.url,
                title: item.title ?? 'Untitled PDF',
                abstract: item.description ?? undefined,
                image_url: item.imageUrl ?? undefined,
                source_urls: [item.url],
                created_at: Date.parse(item.sourceCreatedAt),
                updated_at: Date.parse(item.sourceUpdatedAt),
                migration_source: migrationSource,
            }
            return {
                data,
                skipBilling: true,
                waitForFetch: true,
                waitForEnrichment: false,
                waitForIndexing: false,
            } satisfies SaveContentInput
        }
        return {
            data: {
                url: normalizeMemexV1ContentUrlForSave(item.url),
                title: item.title ?? undefined,
                description: item.description ?? undefined,
                image_url: item.imageUrl ?? undefined,
                created_at: Date.parse(item.sourceCreatedAt),
                updated_at: Date.parse(item.sourceUpdatedAt),
                migration_source: migrationSource,
            },
            provider: item.contentType === 'twitter' ? 'rapidapi' : undefined,
            skipBilling: true,
            waitForFetch: true,
            waitForEnrichment: false,
            waitForIndexing: false,
        } satisfies SaveContentUrlInput
    }

    private async prepareContentPayloadForItem(params: {
        run: MigrationRun
        item: MemexV1ProjectedContent
        deps: FunctionHandlerDeps
    }): Promise<SaveContentItemInput> {
        const payload = this.contentPayloadForItem(params.item)
        if (!params.item.pdfSourceUploadId) return payload

        const bytes = await this.source.readStoredPdf(
            params.run.legacy_firebase_uid,
            params.item.pdfSourceUploadId,
        )
        const pdfSourceStorage =
            await params.deps.pageInteractionsRuntimeWorkflow.uploadInlinePdfSourceForInitialization(
                {
                    userId: params.run.destination_user_id,
                    pdfSource: {
                        pdfBase64: Buffer.from(bytes).toString('base64'),
                        sourceFileName: `${params.item.contentId}.pdf`,
                    },
                },
            )
        return { ...payload, pdfSourceStorage }
    }

    private contentRequestSeed(params: {
        run: MigrationRun
        item: MemexV1ProjectedContent
        payload: SaveContentItemInput
        queueOrderTimestamp?: number
    }): MigrationProcessingRequestSeed {
        return {
            id:
                params.queueOrderTimestamp == null
                    ? randomUUID()
                    : orderedMigrationRequestId(params.queueOrderTimestamp),
            user_id: params.run.destination_user_id,
            source: MEMEX_V1_CONTENT_MIGRATION_ITEM_SOURCE,
            migration_run_id: params.run.id,
            migration_item_id: params.item.contentId,
            migration_item_kind: 'content',
            migration_completed_at: null,
            migration_error: null,
            content_entity_id: null,
            content_type: params.item.contentType,
            original_payload: toCommonJson(params.payload),
            result_payload: toCommonJson({
                sourceSnapshot: params.item,
            }),
            current_stage: 'fetch',
            overall_status: 'queued',
            fetch_status: 'pending',
            fetch_attempts: 0,
            enrichment_status: 'pending',
            indexing_status: 'pending',
            auto_tagging_status: 'pending',
        }
    }

    private reusableStagedPdfPayload(
        item: MemexV1ProjectedContent,
    ): SaveContentItemInput | null {
        const request = this.requests.get(item.contentId)
        if (!request) return null
        const payload = request.original_payload
        try {
            assertQueuedSaveContentPayload(payload)
        } catch {
            return null
        }
        const queuedPayload: SaveContentItemInput = payload
        if (
            !('pdfSourceStorage' in queuedPayload) ||
            !queuedPayload.pdfSourceStorage?.storagePath
        ) {
            return null
        }
        return { ...queuedPayload, skipBilling: true }
    }

    private async stageContentRequests(
        run: MigrationRun,
        projection: MemexV1Projection,
        workerId: string,
    ): Promise<void> {
        const items = earliestContentItems(projection.content)
        const deps = this.createFunctionDeps(run.destination_user_id)
        const queueBaseTimestamp = Date.now()
        for (let offset = 0; offset < items.length; ) {
            const hasPdfSource = Boolean(items[offset].pdfSourceUploadId)
            const batchLimit = hasPdfSource ? 20 : 250
            const batch: MemexV1ProjectedContent[] = []
            while (
                offset + batch.length < items.length &&
                batch.length < batchLimit &&
                Boolean(items[offset + batch.length].pdfSourceUploadId) ===
                    hasPdfSource
            ) {
                batch.push(items[offset + batch.length])
            }
            const seeds = await mapWithConcurrency({
                items: batch,
                concurrency: 8,
                mapper: async (item, index) => {
                    const payload = !item.pdfSourceUploadId
                        ? this.contentPayloadForItem(item)
                        : (this.reusableStagedPdfPayload(item) ??
                          (this.completedContent.has(item.contentId)
                              ? this.contentPayloadForItem(item)
                              : await this.prepareContentPayloadForItem({
                                    run,
                                    item,
                                    deps,
                                })))
                    return this.contentRequestSeed({
                        run,
                        item,
                        payload,
                        queueOrderTimestamp:
                            queueBaseTimestamp + offset + index,
                    })
                },
            })
            await this.progressStorage.seedRequests(seeds, workerId)
            await this.loadRequests(run.id)
            await this.renewLease(run.id, workerId)
            offset += batch.length
        }
    }

    private contentManifestProgress(): {
        total: number
        pending: number
    } {
        const contentRequests = [...this.requests.values()].filter(
            (request) => request.migration_item_kind === 'content',
        )
        return {
            total: contentRequests.length,
            pending: contentRequests.filter(
                (request) =>
                    request.overall_status !== 'completed' &&
                    request.overall_status !== 'failed',
            ).length,
        }
    }

    private async deferForContentProcessing(runId: string): Promise<void> {
        await this.updateRun(runId, {
            status: 'running',
            stage: 'v1_content_processing',
            next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
            lease_owner: null,
            lease_expires_at: null,
            consecutive_failures: 0,
            failure_code: null,
        })
    }

    private async persistContent(
        run: MigrationRun,
        projection: MemexV1Projection,
        workerId: string | null,
        options: {
            continueOnError?: boolean
            concurrency?: number
            persistProgress?: boolean
            forceItemIds?: ReadonlySet<string>
        } = {},
    ): Promise<Map<string, string>> {
        const contentItems = earliestContentItems(projection.content)
        const concurrency = options.concurrency ?? MEMEX_V1_CONTENT_CONCURRENCY
        const resolvedContentIds = this.completedContent
        const deps = this.createFunctionDeps(run.destination_user_id)
        const shouldPersistProgress = Boolean(
            workerId || options.persistProgress,
        )
        if (shouldPersistProgress) {
            await this.progressStorage.seedRequests(
                contentItems.map((item) => ({
                    id: randomUUID(),
                    user_id: run.destination_user_id,
                    source: 'memex-v1-migration',
                    migration_run_id: run.id,
                    migration_item_id: item.contentId,
                    migration_item_kind: 'content',
                    original_payload: toCommonJson(
                        this.contentPayloadForItem(item),
                    ),
                    result_payload: toCommonJson({ sourceSnapshot: item }),
                    overall_status: 'queued',
                    current_stage: 'fetch',
                    fetch_status: 'pending',
                    fetch_attempts: 0,
                })),
                workerId ?? undefined,
            )
            await this.loadRequests(run.id)
            for (const itemId of options.forceItemIds ?? []) {
                this.itemFailures.delete(itemId)
            }
        }
        let finishedSinceCheckpoint = 0
        let checkpointQueue = Promise.resolve()
        let checkpointError: unknown = null
        let pendingError: ContentProcessingPendingError | null = null
        let deferredItems = 0
        const enqueueCheckpoint = () => {
            if (!shouldPersistProgress) return
            finishedSinceCheckpoint += 1
            if (finishedSinceCheckpoint % 25 !== 0) return
            checkpointQueue = checkpointQueue
                .then(() => this.persistProgress(run.id))
                .catch((error: unknown) => {
                    checkpointError = error
                })
        }
        const saveItem = async (
            item: (typeof contentItems)[number],
        ): Promise<string> => {
            const savePayload = await this.prepareContentPayloadForItem({
                run,
                item,
                deps,
            })

            for (let attempt = 1; ; attempt += 1) {
                try {
                    return await this.saveMigrationItem({
                        run,
                        itemId: item.contentId,
                        kind: 'content',
                        payload: savePayload,
                        deps,
                        durable: shouldPersistProgress,
                        reprocess: options.forceItemIds?.has(item.contentId),
                        waitForExistingProcessing: options.forceItemIds?.has(
                            item.contentId,
                        )
                            ? false
                            : undefined,
                    })
                } catch (error) {
                    if (attempt >= 5 || !isRetryableSaveDatabaseError(error)) {
                        throw error
                    }
                    const delayMs = saveLockRetryDelayMilliseconds(attempt)
                    this.backendContext.services.logger.warn(
                        '[user-data-migration-worker] retrying save after transient database timeout',
                        {
                            runId: run.id,
                            itemId: item.contentId,
                            url: savePayload.data.url,
                            attempt,
                            delayMs,
                        },
                    )
                    await wait(delayMs)
                }
            }
        }

        await mapWithConcurrency({
            items: contentItems.filter(
                (item) =>
                    (!resolvedContentIds.has(item.contentId) ||
                        options.forceItemIds?.has(item.contentId)) &&
                    (options.forceItemIds?.has(item.contentId) ||
                        !this.itemFailures.has(item.contentId) ||
                        isRetryableSaveDatabaseError(
                            this.itemFailures.get(item.contentId),
                        )),
            ),
            concurrency,
            mapper: async (item) => {
                if (this.leaseError || checkpointError) return
                try {
                    const contentEntityId = await saveItem(item)
                    resolvedContentIds.set(item.contentId, contentEntityId)
                    this.itemFailures.delete(item.contentId)
                    this.checkpointItem(item.contentId, null, contentEntityId)
                } catch (error) {
                    if (error instanceof MigrationLeaseLostError) {
                        this.leaseError = error
                        return
                    }
                    if (error instanceof ContentProcessingPendingError) {
                        pendingError = error
                        deferredItems += 1
                        return
                    }
                    if (!workerId && !options.continueOnError) throw error
                    this.recordItemFailure(run, item.contentId, error)
                } finally {
                    enqueueCheckpoint()
                }
            },
        })
        await checkpointQueue
        if (this.leaseError) throw this.leaseError
        if (checkpointError) throw checkpointError
        if (shouldPersistProgress) await this.persistProgress(run.id)
        await this.renewLease(run.id, workerId)
        if (pendingError) {
            this.backendContext.services.logger.warn(
                '[user-data-migration-worker] deferred pending content',
                {
                    runId: run.id,
                    deferredItems,
                    resolvedItems: resolvedContentIds.size,
                },
            )
            throw pendingError
        }
        return resolvedContentIds
    }

    private async persistContentTagRelationships(
        run: MigrationRun,
        projection: MemexV1Projection,
        resolvedTagIds: Map<string, string>,
        resolvedContentIds: Map<string, string>,
        workerId: string | null,
    ): Promise<void> {
        const relationships = [
            ...new Map(
                projection.contentTagRelationships.flatMap((relationship) => {
                    const contentEntityId = resolvedContentIds.get(
                        relationship.contentId,
                    )
                    const tagId = resolvedTagIds.get(relationship.tagId)
                    if (!contentEntityId || !tagId) return []
                    return [
                        [
                            `${contentEntityId}:${tagId}`,
                            { contentEntityId, tagId },
                        ] as const,
                    ]
                }),
            ).values(),
        ]
        for (const batch of chunks(
            relationships,
            SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY,
        )) {
            await mapWithConcurrency({
                items: batch,
                concurrency: SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY,
                mapper: async ({ contentEntityId, tagId }) =>
                    this.backendContext.storage.pageInteractions.addTagRelationship(
                        contentEntityId,
                        tagId,
                        { user_id: run.destination_user_id },
                    ),
            })
            await this.renewLease(run.id, workerId)
        }
    }

    async retryFailedContentItems(
        runId: string,
        options: {
            dryRun?: boolean
            includeItems?: boolean
            contentTypes?: string[]
        } = {},
    ): Promise<MemexV1FailedContentRetryResult> {
        const { data: runData, error: runError } = await this.db
            .from('user_data_migration_runs')
            .select(
                'id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage, lease_owner, lease_expires_at, failure_metadata',
            )
            .eq('id', runId)
            .single()
        if (runError) throw runError
        if (runData.stage !== 'paused') {
            throw new Error(
                `Failed-content retry requires a paused migration; ${runId} is at ${runData.stage}`,
            )
        }
        if (
            runData.lease_owner &&
            runData.lease_expires_at &&
            Date.parse(runData.lease_expires_at) > Date.now()
        ) {
            throw new Error(
                'Failed-content retry requires an unleased migration run',
            )
        }

        const run = runData as MigrationRun
        await this.loadProgress(runId)
        const recordedFailureIds = new Set(this.itemFailures.keys())
        const snapshot = await this.source.readSnapshot(run.legacy_firebase_uid)
        const projection = await projectMemexV1Snapshot({
            snapshot,
            destinationUserId: run.destination_user_id,
        })
        const allRetryContent = earliestContentItems(projection.content).filter(
            (item) => recordedFailureIds.has(item.contentId),
        )
        const requestedContentTypes = new Set(
            (options.contentTypes ?? [])
                .map((contentType) => contentType.trim())
                .filter(Boolean),
        )
        const retryContent = allRetryContent.filter(
            (item) =>
                requestedContentTypes.size === 0 ||
                requestedContentTypes.has(item.contentType),
        )
        const allRetryContentIds = new Set(
            allRetryContent.map((item) => item.contentId),
        )
        const retryContentIds = new Set(
            retryContent.map((item) => item.contentId),
        )
        const contentTypes = retryContent.reduce<Record<string, number>>(
            (counts, item) => {
                counts[item.contentType] = (counts[item.contentType] ?? 0) + 1
                return counts
            },
            {},
        )
        const baseResult = {
            runId,
            dryRun: options.dryRun ?? false,
            recordedFailures: recordedFailureIds.size,
            retryableContent: retryContent.length,
            skippedNonContentFailures:
                recordedFailureIds.size - allRetryContentIds.size,
            contentTypes,
            ...(options.includeItems
                ? {
                      items: retryContent.map((item) => ({
                          contentId: item.contentId,
                          sourceContentType: item.sourceContentType,
                          contentType: item.contentType,
                          url: item.url,
                          previousFailure:
                              this.itemFailures.get(item.contentId) ?? '',
                      })),
                  }
                : {}),
        }
        if (options.dryRun) {
            return {
                ...baseResult,
                succeeded: 0,
                failed: 0,
                verifiedLibraryRows: 0,
                remainingFailureMessages: {},
            }
        }

        await this.persistContent(
            run,
            {
                ...projection,
                content: retryContent,
                contentTagRelationships:
                    projection.contentTagRelationships.filter((relationship) =>
                        retryContentIds.has(relationship.contentId),
                    ),
                annotations: [],
                annotationTagRelationships: [],
            },
            null,
            {
                continueOnError: true,
                concurrency: 2,
                persistProgress: true,
            },
        )
        const resolvedTagIds = await this.persistTags(run, projection, null)
        await this.persistContentTagRelationships(
            run,
            {
                ...projection,
                content: retryContent,
                contentTagRelationships:
                    projection.contentTagRelationships.filter((relationship) =>
                        retryContentIds.has(relationship.contentId),
                    ),
            },
            resolvedTagIds,
            this.completedContent,
            null,
        )

        const succeededIds = new Set(
            [...retryContentIds].filter((id) => !this.itemFailures.has(id)),
        )
        const canonicalIds = [...succeededIds]
            .map((id) => this.completedContent.get(id))
            .filter((id): id is string => Boolean(id))
        const libraryResult =
            canonicalIds.length === 0
                ? { data: [], error: null }
                : await this.db
                      .from('user_content_entities')
                      .select('content_id')
                      .eq('user_id', run.destination_user_id)
                      .in('content_id', canonicalIds)
        if (libraryResult.error) throw libraryResult.error

        await this.persistProgress(runId)

        const remainingFailureMessages = [...this.itemFailures.values()].reduce<
            Record<string, number>
        >((counts, message) => {
            counts[message] = (counts[message] ?? 0) + 1
            return counts
        }, {})
        return {
            ...baseResult,
            succeeded: succeededIds.size,
            failed: retryContent.length - succeededIds.size,
            verifiedLibraryRows: libraryResult.data.length,
            remainingFailureMessages,
        }
    }

    async migrateStoredPdfContent(
        runId: string,
        options: { dryRun?: boolean } = {},
    ): Promise<MemexV1StoredPdfMigrationResult> {
        const { data: runData, error: runError } = await this.db
            .from('user_data_migration_runs')
            .select(
                'id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage, lease_owner, lease_expires_at',
            )
            .eq('id', runId)
            .single()
        if (runError) throw runError
        if (!['paused', 'items_failed', 'completed'].includes(runData.stage)) {
            throw new Error(
                `Stored-PDF migration requires a paused, item-failed, or completed migration; ${runId} is at ${runData.stage}`,
            )
        }
        if (
            runData.lease_owner &&
            runData.lease_expires_at &&
            Date.parse(runData.lease_expires_at) > Date.now()
        ) {
            throw new Error('Stored-PDF migration requires an unleased run')
        }

        const run = runData as MigrationRun
        await this.loadProgress(runId)
        const snapshot = await this.source.readSnapshot(run.legacy_firebase_uid)
        const projection = await projectMemexV1Snapshot({
            snapshot,
            destinationUserId: run.destination_user_id,
        })
        const storedPdfs = earliestContentItems(projection.content).filter(
            (item) => item.pdfSourceUploadId != null,
        )
        const selected = storedPdfs.filter(
            (item) => !this.completedContent.has(item.contentId),
        )
        const baseResult = {
            runId,
            dryRun: options.dryRun ?? false,
            projected: storedPdfs.length,
            selected: selected.length,
        }
        if (options.dryRun) {
            return { ...baseResult, succeeded: 0, failed: 0, failures: [] }
        }

        const selectedIds = new Set(selected.map((item) => item.contentId))
        await this.persistContent(
            run,
            {
                ...projection,
                content: selected,
                contentTagRelationships: [],
                annotations: [],
                annotationTagRelationships: [],
            },
            null,
            {
                continueOnError: true,
                concurrency: 2,
                persistProgress: true,
            },
        )
        const resolvedTagIds = await this.persistTags(run, projection, null)
        await this.persistContentTagRelationships(
            run,
            {
                ...projection,
                content: selected,
                contentTagRelationships:
                    projection.contentTagRelationships.filter((relationship) =>
                        selectedIds.has(relationship.contentId),
                    ),
            },
            resolvedTagIds,
            this.completedContent,
            null,
        )

        const failures = selected.flatMap((item) => {
            const message = this.itemFailures.get(item.contentId)
            return message && item.pdfSourceUploadId
                ? [
                      {
                          contentId: item.contentId,
                          uploadId: item.pdfSourceUploadId,
                          message,
                      },
                  ]
                : []
        })
        return {
            ...baseResult,
            succeeded: selected.length - failures.length,
            failed: failures.length,
            failures,
        }
    }

    async runFocusedPendingContentItems(
        runId: string,
        limit = 300,
        options: {
            excludeAttemptedSince?: string
            includePreviouslyFailed?: boolean
        } = {},
    ): Promise<MemexV1FocusedContentResult> {
        const normalizedLimit = Math.max(1, Math.min(Math.trunc(limit), 300))
        const { data: runData, error: runError } = await this.db
            .from('user_data_migration_runs')
            .select(
                'id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage, lease_owner, lease_expires_at',
            )
            .eq('id', runId)
            .single()
        if (runError) throw runError
        if (!['paused', 'items_failed'].includes(runData.stage)) {
            throw new Error(
                `Focused content processing requires a paused or item-failed migration; ${runId} is at ${runData.stage}`,
            )
        }
        if (
            runData.lease_owner &&
            runData.lease_expires_at &&
            Date.parse(runData.lease_expires_at) > Date.now()
        ) {
            throw new Error(
                'Focused content processing requires an unleased migration run',
            )
        }

        const run = runData as MigrationRun
        await this.loadProgress(runId)
        let excludedContentIds = new Set<string>()
        if (options.excludeAttemptedSince) {
            const parsedTimestamp = Date.parse(options.excludeAttemptedSince)
            if (Number.isNaN(parsedTimestamp)) {
                throw new Error(
                    'excludeAttemptedSince must be an ISO timestamp',
                )
            }
            excludedContentIds =
                await this.progressStorage.listAttemptedItemIds({
                    runId,
                    since: new Date(parsedTimestamp).toISOString(),
                })
        }
        const snapshot = await this.source.readSnapshot(run.legacy_firebase_uid)
        const projection = await projectMemexV1Snapshot({
            snapshot,
            destinationUserId: run.destination_user_id,
        })
        const unresolvedContent = earliestContentItems(
            projection.content,
        ).filter(
            (item) =>
                !this.completedContent.has(item.contentId) &&
                !excludedContentIds.has(item.contentId),
        )
        const untouchedContent = unresolvedContent.filter(
            (item) => !this.itemFailures.has(item.contentId),
        )
        const previouslyFailedContent = unresolvedContent.filter((item) =>
            this.itemFailures.has(item.contentId),
        )
        const selectedContent = [
            ...untouchedContent,
            ...(options.includePreviouslyFailed === false
                ? []
                : previouslyFailedContent),
        ].slice(0, normalizedLimit)
        const selectedPreviouslyFailed = selectedContent.filter((item) =>
            this.itemFailures.has(item.contentId),
        ).length
        const selectedIds = new Set(
            selectedContent.map((item) => item.contentId),
        )
        for (const contentId of selectedIds) {
            this.itemFailures.delete(contentId)
        }
        const contentTypes = selectedContent.reduce<Record<string, number>>(
            (counts, item) => {
                counts[item.contentType] = (counts[item.contentType] ?? 0) + 1
                return counts
            },
            {},
        )
        const startedAt = Date.now()

        try {
            await this.persistContent(
                run,
                {
                    ...projection,
                    content: selectedContent,
                    contentTagRelationships: [],
                    annotations: [],
                    annotationTagRelationships: [],
                },
                null,
                {
                    continueOnError: true,
                    concurrency: SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY,
                    persistProgress: true,
                },
            )
        } catch (error) {
            if (!(error instanceof ContentProcessingPendingError)) {
                throw error
            }
        }

        const failures = selectedContent.flatMap((item) => {
            const message = this.itemFailures.get(item.contentId)
            return message
                ? [{ contentId: item.contentId, url: item.url, message }]
                : []
        })
        const succeeded = [...selectedIds].filter((contentId) =>
            this.completedContent.has(contentId),
        ).length
        return {
            runId,
            requestedLimit: normalizedLimit,
            excludedPreviouslyAttempted: excludedContentIds.size,
            selected: selectedContent.length,
            selectedPreviouslyFailed,
            succeeded,
            failed: failures.length,
            elapsedMilliseconds: Date.now() - startedAt,
            contentTypes,
            failures,
        }
    }

    async runRepresentativeContentSample(
        runId: string,
        options: {
            preferredSourceIds?: Partial<Record<string, string>>
        } = {},
    ): Promise<MemexV1SampleMigrationResult> {
        const { data: run, error: runError } = await this.db
            .from('user_data_migration_runs')
            .select(
                'id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, lease_owner, lease_expires_at',
            )
            .eq('id', runId)
            .single()
        if (runError) throw runError
        if (!['completed', 'failed'].includes(run.status)) {
            throw new Error(
                'Sample migration requires a terminal migration run',
            )
        }
        if (
            run.lease_owner &&
            run.lease_expires_at &&
            Date.parse(run.lease_expires_at) > Date.now()
        ) {
            throw new Error(
                'Sample migration requires an unleased migration run',
            )
        }

        const snapshot = await this.source.readSnapshot(run.legacy_firebase_uid)
        const fullProjection = await projectMemexV1Snapshot({
            snapshot,
            destinationUserId: run.destination_user_id,
        })
        const annotationsByParent = new Map<
            string,
            typeof fullProjection.annotations
        >()
        for (const annotation of fullProjection.annotations) {
            const annotations =
                annotationsByParent.get(annotation.parentContentId) ?? []
            annotations.push(annotation)
            annotationsByParent.set(annotation.parentContentId, annotations)
        }
        const tagCountByContent = new Map<string, number>()
        for (const relationship of fullProjection.contentTagRelationships) {
            tagCountByContent.set(
                relationship.contentId,
                (tagCountByContent.get(relationship.contentId) ?? 0) + 1,
            )
        }
        const uniqueContent = earliestContentItems(fullProjection.content)
        const scoreContent = (contentId: string): number => {
            const annotations = annotationsByParent.get(contentId) ?? []
            return (
                annotations.filter(
                    (annotation) => annotation.selector && annotation.comment,
                ).length *
                    1_000 +
                annotations.filter((annotation) => annotation.selector).length *
                    100 +
                annotations.filter((annotation) => annotation.comment).length *
                    20 +
                (tagCountByContent.get(contentId) ?? 0)
            )
        }
        const compareCandidates = (
            left: (typeof uniqueContent)[number],
            right: (typeof uniqueContent)[number],
        ): number =>
            scoreContent(right.contentId) - scoreContent(left.contentId) ||
            Date.parse(left.sourceCreatedAt) - Date.parse(right.sourceCreatedAt)

        const annotatedWebCandidates = uniqueContent
            .filter(
                (item) =>
                    item.sourceContentType === 'web' &&
                    (annotationsByParent.get(item.contentId)?.length ?? 0) > 0,
            )
            .sort(compareCandidates)
        let preferredAnnotatedWeb:
            | {
                  item: (typeof uniqueContent)[number]
                  expectedPreviewImageUrl: string
              }
            | undefined
        for (const batch of chunks(annotatedWebCandidates.slice(0, 60), 5)) {
            const fetched = await Promise.all(
                batch.map(async (item) => ({
                    item,
                    metadata: await fetchPublicWebPageContent({
                        url: item.url,
                        service: this.backendContext.services.pageInteractions,
                        logger: this.backendContext.services.logger,
                    }).catch(() => null),
                })),
            )
            const match = fetched.find((result) => result.metadata?.image_url)
            if (match?.metadata?.image_url) {
                preferredAnnotatedWeb = {
                    item: match.item,
                    expectedPreviewImageUrl: match.metadata.image_url,
                }
                break
            }
        }

        const annotatedCandidates = uniqueContent
            .filter(
                (item) =>
                    (annotationsByParent.get(item.contentId)?.length ?? 0) > 0,
            )
            .sort(compareCandidates)
        const annotationParent =
            preferredAnnotatedWeb?.item ?? annotatedCandidates[0]
        if (!annotationParent) {
            throw new Error('Could not find a usable V1 annotation sample')
        }
        const selectedAnnotation = (
            annotationsByParent.get(annotationParent.contentId) ?? []
        ).sort(
            (left, right) =>
                Number(Boolean(right.selector && right.comment)) -
                    Number(Boolean(left.selector && left.comment)) ||
                Number(Boolean(right.selector)) -
                    Number(Boolean(left.selector)) ||
                Number(Boolean(right.comment)) - Number(Boolean(left.comment)),
        )[0]
        if (!selectedAnnotation) {
            throw new Error('Could not resolve the selected V1 annotation')
        }

        const findReachableRepresentative = async <T>(
            sourceContentType: string,
            preflight: (url: string) => Promise<T>,
            accept: (value: T) => boolean = () => true,
        ): Promise<{
            item: (typeof uniqueContent)[number]
            value: T
        } | null> => {
            const candidates = uniqueContent
                .filter((item) => item.sourceContentType === sourceContentType)
                .sort((left, right) => {
                    const preferredSourceId =
                        options.preferredSourceIds?.[sourceContentType]
                    return (
                        Number(right.sourceId === preferredSourceId) -
                            Number(left.sourceId === preferredSourceId) ||
                        left.sourceId.localeCompare(right.sourceId)
                    )
                })
            for (const item of candidates.slice(0, 20)) {
                for (let attempt = 1; attempt <= 2; attempt += 1) {
                    try {
                        const value = await preflight(item.url)
                        if (!accept(value)) break
                        return { item, value }
                    } catch {
                        // A sample should choose a currently fetchable source
                        // without persisting each failed candidate first.
                    }
                }
            }
            return null
        }
        const sampleDeps = this.createFunctionDeps(run.destination_user_id)
        const [
            reachableFacebook,
            reachableInstagramProfile,
            reachableLinkedIn,
        ] = await Promise.all([
            findReachableRepresentative('facebook', (url) =>
                this.backendContext.socialSaveWorkflow.getFacebookPostData({
                    deps: sampleDeps,
                    sourceUrl: url,
                }),
            ),
            findReachableRepresentative('instagramProfile', (url) =>
                this.backendContext.socialSaveWorkflow.getInstagramProfileData({
                    sourceUrl: url,
                }),
            ),
            findReachableRepresentative(
                'linkedin',
                (url) =>
                    getLinkedInPostSaveData(
                        url,
                        this.backendContext.services.linkedIn,
                    ),
                (post) => post.quotedPostUrl == null,
            ),
        ])

        const selectedByType = new Map<string, (typeof uniqueContent)[number]>([
            [annotationParent.sourceContentType, annotationParent],
        ])
        if (reachableFacebook) {
            selectedByType.set('facebook', reachableFacebook.item)
        }
        if (reachableInstagramProfile) {
            selectedByType.set(
                'instagramProfile',
                reachableInstagramProfile.item,
            )
        }
        if (reachableLinkedIn) {
            selectedByType.set('linkedin', reachableLinkedIn.item)
        }
        for (const item of [...uniqueContent].sort(compareCandidates)) {
            if (!selectedByType.has(item.sourceContentType)) {
                selectedByType.set(item.sourceContentType, item)
            }
        }
        const selectedContent = [...selectedByType.values()].sort(
            (left, right) => left.contentType.localeCompare(right.contentType),
        )
        const selectedContentIds = new Set(
            selectedContent.map((item) => item.contentId),
        )
        const contentTagRelationships =
            fullProjection.contentTagRelationships.filter((relationship) =>
                selectedContentIds.has(relationship.contentId),
            )
        const annotationTagRelationships =
            fullProjection.annotationTagRelationships.filter(
                (relationship) =>
                    relationship.annotationId === selectedAnnotation.id,
            )
        const tagIds = new Set(
            [...contentTagRelationships, ...annotationTagRelationships].map(
                (relationship) => relationship.tagId,
            ),
        )
        const sampleProjection: MemexV1Projection = {
            ...fullProjection,
            content: selectedContent,
            tags: fullProjection.tags.filter((tag) => tagIds.has(tag.id)),
            annotations: [selectedAnnotation],
            contentTagRelationships,
            annotationTagRelationships,
        }

        this.completedContent = new Map()
        this.completedAnnotations = new Set()
        this.itemFailures = new Map()
        this.requests.clear()
        this.pendingCheckpoints.clear()
        const failedContent: MemexV1SampleMigrationResult['failedContent'] = []
        const resolvedContentIds = this.completedContent
        for (const item of selectedContent) {
            try {
                await this.persistContent(
                    run,
                    {
                        ...sampleProjection,
                        content: [item],
                        contentTagRelationships: contentTagRelationships.filter(
                            (relationship) =>
                                relationship.contentId === item.contentId,
                        ),
                        annotations: [],
                        annotationTagRelationships: [],
                    },
                    null,
                )
            } catch (error) {
                failedContent.push({
                    sourceContentType: item.sourceContentType,
                    contentType: item.contentType,
                    sourceId: item.sourceId,
                    url: item.url,
                    message: getMigrationErrorMessage(error),
                })
            }
        }

        const resolvedTagIds = await this.persistTags(
            run,
            sampleProjection,
            null,
        )
        await this.persistContentTagRelationships(
            run,
            sampleProjection,
            resolvedTagIds,
            resolvedContentIds,
            null,
        )

        let annotationFailure: string | null = null
        if (resolvedContentIds.has(selectedAnnotation.parentContentId)) {
            const annotationFailures = await this.persistAnnotations(
                run,
                sampleProjection,
                resolvedTagIds,
                resolvedContentIds,
                null,
                { continueOnError: true },
            )
            annotationFailure = annotationFailures[0]?.message ?? null
        } else {
            annotationFailure = 'The annotation parent content failed to import'
        }

        const importedContent: MemexV1SampleMigrationResult['importedContent'] =
            []
        for (const item of selectedContent) {
            const contentId = resolvedContentIds.get(item.contentId)
            if (!contentId) continue
            const [entityResult, libraryResult, processingResult] =
                await Promise.all([
                    this.db
                        .from('content_entities')
                        .select('id, created_at, metadata')
                        .eq('id', contentId)
                        .single(),
                    this.db
                        .from('user_content_entities')
                        .select('id, created_at')
                        .eq('user_id', run.destination_user_id)
                        .eq('content_id', contentId)
                        .single(),
                    this.db
                        .from('content_processing_requests')
                        .select('overall_status')
                        .eq('content_entity_id', contentId)
                        .order('created_at', { ascending: false })
                        .limit(1)
                        .maybeSingle(),
                ])
            if (entityResult.error) throw entityResult.error
            if (libraryResult.error) throw libraryResult.error
            if (processingResult.error) throw processingResult.error

            const entityMetadata = entityResult.data.metadata as Record<
                string,
                unknown
            >
            importedContent.push({
                sourceContentType: item.sourceContentType,
                contentType: item.contentType,
                sourceId: item.sourceId,
                contentId,
                libraryId: libraryResult.data.id,
                url: item.url,
                legacyCreatedAt: item.sourceCreatedAt,
                storedCreatedAt: entityResult.data.created_at,
                libraryCreatedAt: libraryResult.data.created_at,
                title:
                    typeof entityMetadata.title === 'string'
                        ? entityMetadata.title
                        : null,
                previewImageUrl:
                    typeof entityMetadata.image_url === 'string'
                        ? entityMetadata.image_url
                        : null,
                expectedPreviewImageUrl:
                    preferredAnnotatedWeb?.item.contentId === item.contentId
                        ? preferredAnnotatedWeb.expectedPreviewImageUrl
                        : null,
                processingStatus: processingResult.data?.overall_status ?? null,
                importedTagCount: contentTagRelationships.filter(
                    (relationship) =>
                        relationship.contentId === item.contentId &&
                        resolvedTagIds.has(relationship.tagId),
                ).length,
            })
        }

        const annotationResult = annotationFailure
            ? null
            : await this.db
                  .from('content_entities')
                  .select('metadata')
                  .eq('id', selectedAnnotation.id)
                  .single()
        if (annotationResult?.error) throw annotationResult.error
        const selectorResult =
            !annotationFailure && selectedAnnotation.selector
                ? await this.db
                      .from('content_entities')
                      .select('metadata')
                      .eq('id', selectedAnnotation.selector.id)
                      .single()
                : null
        if (selectorResult?.error) throw selectorResult.error
        const relationshipIds = [
            selectedAnnotation.id,
            selectedAnnotation.selector?.id,
        ].filter((value): value is string => value != null)
        const relationshipResult = annotationFailure
            ? null
            : await this.db
                  .from('content_entities_relationships')
                  .select('source_id, target_id, relationship_type')
                  .in('source_id', relationshipIds)
        if (relationshipResult?.error) throw relationshipResult.error

        const annotationMetadata = annotationResult?.data.metadata as
            | Record<string, unknown>
            | undefined
        const selectorMetadata = selectorResult?.data.metadata as
            | Record<string, unknown>
            | undefined
        const annotationContent = annotationMetadata?.content
        const selectorContent = selectorMetadata?.content
        const canonicalParentContentId = resolvedContentIds.get(
            selectedAnnotation.parentContentId,
        )
        const relationships = relationshipResult?.data ?? []
        return {
            availableContentTypes: [...selectedByType.keys()].sort(),
            importedContent,
            failedContent,
            importedTagCount: resolvedTagIds.size,
            annotation:
                annotationFailure || !canonicalParentContentId
                    ? null
                    : {
                          sourceId: selectedAnnotation.sourceId,
                          annotationId: selectedAnnotation.id,
                          selectorId: selectedAnnotation.selector?.id ?? null,
                          parentContentId: canonicalParentContentId,
                          hasComment: Boolean(selectedAnnotation.comment),
                          hasHighlight: Boolean(selectedAnnotation.selector),
                          annotationHasReferenceBlock: containsNodeType(
                              annotationContent,
                              'memex-reference',
                          ),
                          annotationContainsRawHtml:
                              typeof annotationContent === 'string' ||
                              /<\/?(?:div|span|p)\b/i.test(
                                  JSON.stringify(annotationContent ?? ''),
                              ),
                          selectorHasFormattedContent:
                              containsNodeType(selectorContent, 'paragraph') &&
                              containsNodeType(selectorContent, 'text'),
                          annotationReferencesSelector:
                              selectedAnnotation.selector
                                  ? relationships.some(
                                        (relationship) =>
                                            relationship.source_id ===
                                                selectedAnnotation.id &&
                                            relationship.target_id ===
                                                selectedAnnotation.selector?.id,
                                    )
                                  : true,
                          selectorReferencesParent: selectedAnnotation.selector
                              ? relationships.some(
                                    (relationship) =>
                                        relationship.source_id ===
                                            selectedAnnotation.selector?.id &&
                                        relationship.target_id ===
                                            canonicalParentContentId,
                                )
                              : true,
                      },
            annotationFailure,
        }
    }

    private async persistTags(
        run: MigrationRun,
        projection: MemexV1Projection,
        workerId: string | null,
    ): Promise<Map<string, string>> {
        const resolvedTagIds = new Map<string, string>()

        const tagsByName = new Map<string, MemexV1Projection['tags']>()
        for (const tag of projection.tags) {
            const lookupKey = tag.name.trim().toLowerCase()
            const tags = tagsByName.get(lookupKey) ?? []
            tags.push(tag)
            tagsByName.set(lookupKey, tags)
        }

        const { data: existingTags, error: existingTagsError } = await this.db
            .from('user_tags')
            .select('id')
            .eq('user_id', run.destination_user_id)
        if (existingTagsError) throw existingTagsError
        const existingTagIds = new Set(existingTags?.map((tag) => tag.id))
        for (const tag of projection.tags) {
            if (existingTagIds.has(tag.id)) {
                resolvedTagIds.set(tag.id, tag.id)
            }
        }

        const missingTagGroups = [...tagsByName.values()].filter((tags) =>
            tags.every((tag) => !resolvedTagIds.has(tag.id)),
        )
        for (const tagGroups of chunks(missingTagGroups, 25)) {
            const saved = await mapWithConcurrency({
                items: tagGroups,
                concurrency: 25,
                mapper: async (tags) => {
                    const tag = tags[0]
                    const result =
                        await this.backendContext.storage.pageInteractions.createTagEntity(
                            {
                                id: tag.id,
                                name: tag.name,
                                created_at: Date.parse(tag.createdAt),
                                updated_at: Date.parse(tag.updatedAt),
                            } as TagEntity,
                            run.destination_user_id,
                        )
                    return { tags, id: result.id }
                },
            })
            for (const { tags, id } of saved) {
                for (const tag of tags) resolvedTagIds.set(tag.id, id)
            }
            await this.renewLease(run.id, workerId)
        }
        return resolvedTagIds
    }

    private async persistAnnotations(
        run: MigrationRun,
        projection: MemexV1Projection,
        resolvedTagIds: Map<string, string>,
        resolvedContentIds: Map<string, string>,
        workerId: string | null,
        options: {
            continueOnError?: boolean
            persistProgress?: boolean
            retryItemIds?: ReadonlySet<string>
        } = {},
    ): Promise<AnnotationPersistenceFailure[]> {
        const tagIdsByAnnotation = new Map<string, string[]>()
        for (const relationship of projection.annotationTagRelationships) {
            const tagId = resolvedTagIds.get(relationship.tagId)
            if (!tagId) continue
            const tagIds =
                tagIdsByAnnotation.get(relationship.annotationId) ?? []
            tagIds.push(tagId)
            tagIdsByAnnotation.set(relationship.annotationId, tagIds)
        }
        const deps = this.createFunctionDeps(run.destination_user_id)
        const durable = Boolean(workerId || options.persistProgress)
        const failures: AnnotationPersistenceFailure[] = []
        let pendingError: ContentProcessingPendingError | null = null
        if (durable) {
            await this.progressStorage.seedRequests(
                projection.annotations.map((annotation) => ({
                    id: randomUUID(),
                    user_id: run.destination_user_id,
                    source: 'memex-v1-migration',
                    migration_run_id: run.id,
                    migration_item_id: annotation.id,
                    migration_item_kind: 'annotation',
                    original_payload: {},
                    content_type: 'annotation',
                    overall_status: 'queued',
                    current_stage: 'fetch',
                    fetch_status: 'pending',
                    fetch_attempts: 0,
                })),
                workerId ?? undefined,
            )
            await this.loadRequests(run.id)
            for (const itemId of options.retryItemIds ?? []) {
                this.itemFailures.delete(itemId)
            }
        }
        const mediaAnnotations = projection.annotations.filter(
            (annotation) =>
                annotation.images?.length &&
                resolvedContentIds.has(annotation.parentContentId),
        )
        const existingAnnotations = await this.loadUserOwnedContentIds({
            userId: run.destination_user_id,
            contentIds: mediaAnnotations.map((annotation) => annotation.id),
        })
        // Create missing annotation identities before uploading their images.
        // Completion is recorded only after the final canonical relationship save.
        for (const annotation of mediaAnnotations) {
            if (existingAnnotations.has(annotation.id)) continue
            await this.renewLease(run.id, workerId)
            await saveContentEntity(
                {
                    data: {
                        id: annotation.id,
                        type: 'annotation',
                        private: true,
                        content: annotationTextBeforeRelationships(
                            annotation.content as JSONContent,
                        ),
                        text: annotation.text,
                        created_at: Date.parse(annotation.createdAt),
                    },
                    skipBilling: true,
                    skipEnrichmentScheduling: true,
                },
                deps,
                { source: 'memex-v1-migration' },
            )
        }
        if (workerId)
            await this.updateRun(run.id, { stage: 'v1_annotation_images' })
        const uniqueImages = new Map(
            mediaAnnotations.flatMap((annotation) =>
                (annotation.images ?? []).map(
                    (image) => [image.id, { image, annotation }] as const,
                ),
            ),
        )
        const imagePayload = ({
            image,
            annotation,
        }: {
            image: MemexV1AnnotationImage
            annotation: MemexV1ProjectedAnnotation
        }): SaveContentItemInput => ({
            data: {
                id: image.id,
                type: 'image',
                asset_id: image.id,
                is_reference: true,
                created_at: Date.parse(annotation.createdAt),
                updated_at: Date.parse(annotation.updatedAt),
            },
            skipBilling: true,
            waitForEnrichment: false,
            waitForIndexing: false,
        })
        if (durable && uniqueImages.size) {
            await this.progressStorage.seedRequests(
                [...uniqueImages.values()].map((item) => ({
                    id: randomUUID(),
                    user_id: run.destination_user_id,
                    source: 'memex-v1-migration',
                    migration_run_id: run.id,
                    migration_item_id: `image:${item.image.id}`,
                    migration_item_kind: 'image',
                    content_type: 'image',
                    original_payload: toCommonJson(imagePayload(item)),
                    overall_status: 'queued',
                })),
                workerId ?? undefined,
            )
            await this.loadRequests(run.id)
        }
        const imageFailures = new Map<string, string>()
        await mapWithConcurrency({
            items: [...uniqueImages.values()],
            concurrency: 5,
            mapper: async (item) => {
                const itemId = `image:${item.image.id}`
                const request = this.requests.get(itemId)
                if (
                    durable &&
                    request?.migration_completed_at &&
                    !request.migration_error
                )
                    return
                try {
                    await this.renewLease(run.id, workerId)
                    const asset = item.image.sourceUrl
                        ? await deps.services.images.fetchRemoteImageAsset(
                              item.image.sourceUrl,
                          )
                        : await this.source.readAnnotationImage(
                              item.image.sourceId,
                          )
                    const uploadAsset =
                        asset.contentType === 'image/svg+xml'
                            ? await convertSvgAnnotationImageToWebp(asset)
                            : asset
                    await uploadImage(
                        {
                            id: item.image.id,
                            bytesBase64: Buffer.from(
                                uploadAsset.bytes,
                            ).toString('base64'),
                            mimeType: uploadAsset.contentType,
                            skipContentEntitySave: true,
                        },
                        deps,
                    )
                    await this.saveMigrationItem({
                        run,
                        itemId,
                        kind: 'image',
                        deps,
                        durable,
                        waitForExistingProcessing: false,
                        payload: imagePayload(item),
                    })
                    if (durable) {
                        this.itemFailures.delete(itemId)
                        this.checkpointItem(itemId, null, item.image.id)
                    }
                } catch (error) {
                    if (error instanceof MigrationLeaseLostError) {
                        this.leaseError = error
                        return
                    }
                    if (error instanceof ContentProcessingPendingError) {
                        pendingError = error
                        return
                    }
                    const message = getMigrationErrorMessage(error)
                    imageFailures.set(item.image.id, message)
                    this.recordItemFailure(run, itemId, error)
                }
            },
        })
        if (this.leaseError) throw this.leaseError
        if (durable) await this.persistProgress(run.id)
        if (pendingError) throw pendingError
        if (workerId)
            await this.updateRun(run.id, {
                stage: 'v1_annotation_relationships',
            })
        for (const batch of chunks(
            projection.annotations,
            SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY,
        )) {
            await mapWithConcurrency({
                items: batch,
                concurrency: SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY,
                mapper: async (annotation) => {
                    if (this.leaseError) return
                    const hasFailedImage = annotation.images?.some((image) =>
                        Boolean(
                            this.requests.get(`image:${image.id}`)
                                ?.migration_error,
                        ),
                    )
                    if (
                        durable &&
                        this.completedAnnotations.has(annotation.id) &&
                        (!annotation.images?.length ||
                            (
                                this.requests.get(annotation.id)
                                    ?.result_payload as {
                                    annotationImageMappingVersion?: number
                                } | null
                            )?.annotationImageMappingVersion === 1) &&
                        !hasFailedImage
                    )
                        return
                    try {
                        const availableImages = (
                            annotation.images ?? []
                        ).filter((image) => !imageFailures.has(image.id))
                        const unavailableReferenceIds = new Set(
                            (annotation.images ?? [])
                                .filter((image) => imageFailures.has(image.id))
                                .flatMap((image) => [
                                    image.id,
                                    ...(image.selectorId
                                        ? [image.selectorId]
                                        : []),
                                ]),
                        )
                        const targetContentId = resolvedContentIds.get(
                            annotation.parentContentId,
                        )
                        if (!targetContentId) {
                            throw new Error(
                                `Could not resolve migrated content for annotation ${annotation.sourceId}`,
                            )
                        }
                        const selectorMetadata =
                            annotation.selector?.metadata &&
                            typeof annotation.selector.metadata === 'object' &&
                            !Array.isArray(annotation.selector.metadata)
                                ? annotation.selector.metadata
                                : {}
                        await this.saveMigrationItem({
                            run,
                            itemId: annotation.id,
                            kind: 'annotation',
                            deps,
                            durable,
                            reprocess: Boolean(
                                annotation.images?.length ||
                                options.retryItemIds?.has(annotation.id),
                            ),
                            payload: {
                                data: {
                                    id: annotation.id,
                                    type: 'annotation',
                                    private: true,
                                    external_id: annotation.externalId,
                                    content:
                                        removeUnavailableAnnotationImageReferences(
                                            annotation.content as JSONContent,
                                            unavailableReferenceIds,
                                        ),
                                    text: annotation.text,
                                    tag_ids: [
                                        ...new Set(
                                            tagIdsByAnnotation.get(
                                                annotation.id,
                                            ) ?? [],
                                        ),
                                    ],
                                    created_at: Date.parse(
                                        annotation.createdAt,
                                    ),
                                    updated_at: Date.parse(
                                        annotation.updatedAt,
                                    ),
                                    migration_source: {
                                        project_id:
                                            MEMEX_V1_FIREBASE_PROJECT_ID,
                                        collection: 'personalAnnotation',
                                        source_id: annotation.sourceId,
                                    },
                                } as ContentEntity,
                                relatedContentIds: [
                                    targetContentId,
                                    ...(annotation.selector
                                        ? [annotation.selector.id]
                                        : []),
                                    ...availableImages.flatMap((image) => [
                                        image.id,
                                        ...(image.selectorId
                                            ? [image.selectorId]
                                            : []),
                                    ]),
                                ],
                                unsavedReferences: [
                                    ...(annotation.selector
                                        ? [
                                              {
                                                  clientReferenceId:
                                                      annotation.selector.id,
                                                  relationship_type:
                                                      'selector' as const,
                                                  entity: {
                                                      ...selectorMetadata,
                                                      id: annotation.selector
                                                          .id,
                                                      type: 'selector',
                                                      target_id:
                                                          targetContentId,
                                                      created_at: Date.parse(
                                                          annotation.createdAt,
                                                      ),
                                                      updated_at: Date.parse(
                                                          annotation.updatedAt,
                                                      ),
                                                      unsaved: true,
                                                  } as ContentEntity & {
                                                      unsaved: true
                                                  },
                                              },
                                          ]
                                        : []),
                                    ...availableImages.flatMap((image) =>
                                        image.selectorId
                                            ? [
                                                  {
                                                      clientReferenceId:
                                                          image.selectorId,
                                                      relationship_type:
                                                          'selector' as const,
                                                      entity: {
                                                          id: image.selectorId,
                                                          type: 'selector' as const,
                                                          selector_type:
                                                              'video_screenshot' as const,
                                                          target_id:
                                                              targetContentId,
                                                          image_id: image.id,
                                                          start_time:
                                                              image.startTime!,
                                                          created_at:
                                                              Date.parse(
                                                                  annotation.createdAt,
                                                              ),
                                                          updated_at:
                                                              Date.parse(
                                                                  annotation.updatedAt,
                                                              ),
                                                          unsaved:
                                                              true as const,
                                                      },
                                                  },
                                              ]
                                            : [],
                                    ),
                                ],
                                skipBilling: true,
                                waitForEnrichment: true,
                                waitForIndexing: false,
                            },
                        })
                        const expectedReferenceTargetIds = new Set([
                            targetContentId,
                            ...(annotation.selector
                                ? [annotation.selector.id]
                                : []),
                            ...availableImages.flatMap((image) => [
                                image.id,
                                ...(image.selectorId ? [image.selectorId] : []),
                            ]),
                        ])
                        const { data: outgoingReferences, error: readError } =
                            await this.db
                                .from('content_entities_relationships')
                                .select('target_id')
                                .eq('source_id', annotation.id)
                                .eq('relationship_type', 'reference')
                        if (readError) throw readError
                        const staleTargetIds = [
                            ...new Set(
                                (outgoingReferences ?? [])
                                    .map((relationship) =>
                                        relationship.target_id?.trim(),
                                    )
                                    .filter(
                                        (targetId): targetId is string =>
                                            Boolean(targetId) &&
                                            !expectedReferenceTargetIds.has(
                                                targetId,
                                            ),
                                    ),
                            ),
                        ]
                        if (staleTargetIds.length > 0) {
                            const { error: deleteError } = await this.db
                                .from('content_entities_relationships')
                                .delete()
                                .eq('source_id', annotation.id)
                                .eq('relationship_type', 'reference')
                                .in('target_id', staleTargetIds)
                            if (deleteError) throw deleteError
                        }
                        if (durable) {
                            const request = this.requests.get(annotation.id)
                            if (request && annotation.images?.length)
                                await this.progressStorage.markAnnotationImagesMapped(
                                    request,
                                )
                            this.completedAnnotations.add(annotation.id)
                            this.itemFailures.delete(annotation.id)
                            this.checkpointItem(
                                annotation.id,
                                null,
                                annotation.id,
                            )
                        }
                    } catch (error) {
                        if (error instanceof MigrationLeaseLostError) {
                            this.leaseError = error
                            return
                        }
                        if (error instanceof ContentProcessingPendingError) {
                            pendingError = error
                            return
                        }
                        if (durable) {
                            this.recordItemFailure(run, annotation.id, error)
                        }
                        if (options.continueOnError) {
                            failures.push({
                                annotationId: annotation.id,
                                message: getMigrationErrorMessage(error),
                            })
                        } else if (!durable) {
                            throw error
                        }
                    }
                },
            })
            if (this.leaseError) throw this.leaseError
            if (durable) await this.persistProgress(run.id)
            await this.renewLease(run.id, workerId)
            if (pendingError) throw pendingError
        }
        return failures
    }

    private async loadUserOwnedContentIds(params: {
        userId: string
        contentIds: string[]
    }): Promise<Set<string>> {
        const existingIds = new Set<string>()
        for (const batch of chunks(params.contentIds, 250)) {
            if (batch.length === 0) continue
            const { data, error } = await this.db
                .from('user_content_entities')
                .select('content_id')
                .eq('user_id', params.userId)
                .in('content_id', batch)
            if (error) throw error
            for (const row of data ?? []) existingIds.add(row.content_id)
        }
        return existingIds
    }

    async repairMissingAnnotationParents(
        runId: string,
        options: {
            dryRun?: boolean
            expectedPlanHash?: string
            parentContentIds?: string[]
        } = {},
    ): Promise<MemexV1MissingAnnotationParentRepairResult> {
        if (options.parentContentIds?.length === 0) {
            throw new Error('Parent content selection must not be empty')
        }
        const requestedParentIds = options.parentContentIds
            ? new Set(options.parentContentIds)
            : null
        const { data, error } = await this.db
            .from('user_data_migration_runs')
            .select(
                'id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage, lease_owner, lease_expires_at',
            )
            .eq('id', runId)
            .single()
        if (error) throw error
        const run = data as MigrationRun
        if (run.status !== 'completed' || run.stage !== 'completed') {
            throw new Error(
                'Missing-parent repair requires a completed migration run',
            )
        }
        if (
            run.lease_owner &&
            run.lease_expires_at &&
            Date.parse(run.lease_expires_at) > Date.now()
        ) {
            throw new Error('Pause the migration before repairing annotations')
        }

        const missingParentErrorPrefix =
            'Could not resolve migrated content for annotation '
        await this.loadProgress(run.id)
        const failedAnnotationRequests = [...this.requests.entries()].filter(
            ([, request]) =>
                request.migration_item_kind === 'annotation' &&
                request.migration_error?.startsWith(missingParentErrorPrefix),
        )
        const snapshot = await this.source.readSnapshot(run.legacy_firebase_uid)
        const projection = await projectMemexV1Snapshot({
            snapshot,
            destinationUserId: run.destination_user_id,
        })
        const projectedAnnotations = new Map(
            projection.annotations.map((annotation) => [
                annotation.id,
                annotation,
            ]),
        )
        const verifiedFailedAnnotations = failedAnnotationRequests.map(
            ([itemId, request]) => {
                const annotation = projectedAnnotations.get(itemId)
                if (
                    !annotation ||
                    request.migration_error !==
                        `${missingParentErrorPrefix}${annotation.sourceId}`
                ) {
                    throw new Error(
                        `Could not verify failed annotation ${itemId} against the V1 snapshot; no repair was started`,
                    )
                }
                return annotation
            },
        )
        const failedAnnotations = requestedParentIds
            ? verifiedFailedAnnotations.filter((annotation) =>
                  requestedParentIds.has(annotation.parentContentId),
              )
            : verifiedFailedAnnotations
        const contentById = new Map(
            earliestContentItems(projection.content).map((item) => [
                item.contentId,
                item,
            ]),
        )
        const targetParentIds = new Set(
            failedAnnotations.map((annotation) => annotation.parentContentId),
        )
        const parentItems = [...targetParentIds].map((contentId) => {
            const item = contentById.get(contentId)
            if (!item) {
                throw new Error(
                    `Could not find V1 root content ${contentId}; no repair was started`,
                )
            }
            return item
        })
        const mappedParentIds = parentItems.flatMap((item) => {
            const id = this.completedContent.get(item.contentId)
            return id ? [id] : []
        })
        const ownedContentIds = await this.loadUserOwnedContentIds({
            userId: run.destination_user_id,
            contentIds: [...targetParentIds, ...mappedParentIds],
        })
        const resolvedParentIds = new Map<string, string>()
        const parentItemsToImport: typeof parentItems = []
        for (const item of parentItems) {
            const mappedId = this.completedContent.get(item.contentId)
            if (mappedId && ownedContentIds.has(mappedId)) {
                resolvedParentIds.set(item.contentId, mappedId)
            } else if (ownedContentIds.has(item.contentId)) {
                resolvedParentIds.set(item.contentId, item.contentId)
            } else {
                this.completedContent.delete(item.contentId)
                parentItemsToImport.push(item)
            }
        }
        const contentTypes = parentItemsToImport.reduce<Record<string, number>>(
            (counts, item) => {
                counts[item.contentType] = (counts[item.contentType] ?? 0) + 1
                return counts
            },
            {},
        )
        const planHash = createHash('sha256')
            .update(
                JSON.stringify({
                    runId,
                    annotationIds: failedAnnotations
                        .map((annotation) => annotation.id)
                        .sort(),
                    parents: parentItems
                        .map((item) => [
                            item.contentId,
                            item.sourceId,
                            item.url,
                        ])
                        .sort(([left], [right]) =>
                            String(left).localeCompare(String(right)),
                        ),
                    parentContentIdsToImport: parentItemsToImport
                        .map((item) => item.contentId)
                        .sort(),
                }),
            )
            .digest('hex')
        const dryRun = options.dryRun !== false
        const result: MemexV1MissingAnnotationParentRepairResult = {
            runId,
            dryRun,
            targetAnnotations: failedAnnotations.length,
            uniqueParentContentItems: parentItems.length,
            parentContentAlreadyAvailable:
                parentItems.length - parentItemsToImport.length,
            parentContentToImport: parentItemsToImport.length,
            parentContentImported: 0,
            parentContentFailed: 0,
            parentContentPending: 0,
            annotationsRetried: 0,
            annotationsSucceeded: 0,
            annotationsFailed: 0,
            annotationsPending: 0,
            annotationsBlockedByParent: 0,
            contentTypes,
            planHash,
        }
        if (dryRun) return result
        if (options.expectedPlanHash !== planHash) {
            throw new Error(
                'Repair plan changed; run a new dry-run before executing',
            )
        }

        if (parentItemsToImport.length > 0) {
            const parentContentIdsToImport = new Set(
                parentItemsToImport.map((item) => item.contentId),
            )
            const parentProjection: MemexV1Projection = {
                ...projection,
                content: parentItemsToImport,
                tags: [],
                contentTagRelationships: [],
                annotations: [],
                annotationTagRelationships: [],
            }
            try {
                await this.persistContent(run, parentProjection, null, {
                    continueOnError: true,
                    concurrency: SAVE_CONTENT_BULK_IMPORT_DEFAULT_CONCURRENCY,
                    persistProgress: true,
                    forceItemIds: parentContentIdsToImport,
                })
            } catch (error) {
                if (!(error instanceof ContentProcessingPendingError))
                    throw error
            }
            await this.loadRequests(run.id)
            const createdParentIds = parentItemsToImport.flatMap((item) => {
                const request = this.requests.get(item.contentId)
                const id =
                    this.completedContent.get(item.contentId) ??
                    request?.content_entity_id
                return id ? [id] : []
            })
            const ownedCreatedParentIds = await this.loadUserOwnedContentIds({
                userId: run.destination_user_id,
                contentIds: createdParentIds,
            })
            for (const item of parentItemsToImport) {
                const request = this.requests.get(item.contentId)
                const id =
                    this.completedContent.get(item.contentId) ??
                    request?.content_entity_id
                if (id && ownedCreatedParentIds.has(id)) {
                    resolvedParentIds.set(item.contentId, id)
                    this.completedContent.set(item.contentId, id)
                }
            }
        }

        const readyAnnotations = failedAnnotations.filter((annotation) =>
            resolvedParentIds.has(annotation.parentContentId),
        )
        result.parentContentImported = parentItemsToImport.filter((item) =>
            resolvedParentIds.has(item.contentId),
        ).length
        result.parentContentPending = parentItemsToImport.filter((item) => {
            if (resolvedParentIds.has(item.contentId)) return false
            const request = this.requests.get(item.contentId)
            return request?.overall_status === 'running'
        }).length
        result.parentContentFailed =
            parentItemsToImport.length -
            result.parentContentImported -
            result.parentContentPending
        result.annotationsBlockedByParent =
            failedAnnotations.length - readyAnnotations.length
        if (readyAnnotations.length === 0) return result

        const readyAnnotationIds = new Set(
            readyAnnotations.map((annotation) => annotation.id),
        )
        const annotationTagRelationships =
            projection.annotationTagRelationships.filter((relationship) =>
                readyAnnotationIds.has(relationship.annotationId),
            )
        const tagIds = new Set(
            annotationTagRelationships.map(
                (relationship) => relationship.tagId,
            ),
        )
        const retryProjection: MemexV1Projection = {
            ...projection,
            content: [],
            contentTagRelationships: [],
            tags: projection.tags.filter((tag) => tagIds.has(tag.id)),
            annotations: readyAnnotations,
            annotationTagRelationships,
        }
        const resolvedTagIds = await this.persistTags(
            run,
            retryProjection,
            null,
        )
        const retryItemIds = new Set(readyAnnotationIds)
        let failures: AnnotationPersistenceFailure[] = []
        try {
            failures = await this.persistAnnotations(
                run,
                retryProjection,
                resolvedTagIds,
                resolvedParentIds,
                null,
                {
                    continueOnError: true,
                    persistProgress: true,
                    retryItemIds,
                },
            )
        } catch (error) {
            if (!(error instanceof ContentProcessingPendingError)) throw error
        }
        result.annotationsRetried = readyAnnotations.length
        result.annotationsSucceeded = readyAnnotations.filter((annotation) =>
            this.completedAnnotations.has(annotation.id),
        ).length
        result.annotationsFailed = failures.length
        result.annotationsPending = Math.max(
            0,
            readyAnnotations.length -
                result.annotationsSucceeded -
                result.annotationsFailed,
        )
        return result
    }

    async repairImportedAnnotations(
        runId: string,
        options: { dryRun?: boolean; imagesOnly?: boolean } = {},
    ): Promise<MemexV1AnnotationRepairResult> {
        const { data, error } = await this.db
            .from('user_data_migration_runs')
            .select(
                'id, legacy_firebase_uid, destination_user_id, consecutive_failures, lease_owner, lease_expires_at',
            )
            .eq('id', runId)
            .single()
        if (error) throw error
        const run = data as MigrationRun
        if (
            run.lease_owner &&
            run.lease_expires_at &&
            Date.parse(run.lease_expires_at) > Date.now()
        ) {
            throw new Error('Pause the migration before repairing annotations')
        }
        await this.loadProgress(run.id)
        const snapshot = await this.source.readSnapshot(run.legacy_firebase_uid)
        const projection = await projectMemexV1Snapshot({
            snapshot,
            destinationUserId: run.destination_user_id,
        })
        const existingAnnotationIds = await this.loadUserOwnedContentIds({
            userId: run.destination_user_id,
            contentIds: [
                ...projection.annotations.map((annotation) => annotation.id),
                ...projection.skippedAnnotationIds.map(
                    (annotation) => annotation.annotationId,
                ),
            ],
        })
        const annotations = projection.annotations.filter((annotation) =>
            options.imagesOnly
                ? Boolean(annotation.images?.length)
                : existingAnnotationIds.has(annotation.id) ||
                  Boolean(annotation.images?.length),
        )
        const repairedAnnotationIds = new Set(
            annotations.map((annotation) => annotation.id),
        )
        const annotationTagRelationships =
            projection.annotationTagRelationships.filter((relationship) =>
                repairedAnnotationIds.has(relationship.annotationId),
            )
        const repairTagIds = new Set(
            annotationTagRelationships.map(
                (relationship) => relationship.tagId,
            ),
        )
        const repairProjection: MemexV1Projection = {
            ...projection,
            annotations,
            tags: projection.tags.filter((tag) => repairTagIds.has(tag.id)),
            annotationTagRelationships,
        }
        const existingParentIds = await this.loadUserOwnedContentIds({
            userId: run.destination_user_id,
            contentIds: [
                ...new Set(
                    annotations.map((annotation) => annotation.parentContentId),
                ),
            ],
        })
        const resolvedContentIds = new Map(
            [...existingParentIds].map((contentId) => [contentId, contentId]),
        )
        const ownedMappedParentIds = await this.loadUserOwnedContentIds({
            userId: run.destination_user_id,
            contentIds: [
                ...new Set(
                    annotations.flatMap((annotation) => {
                        const id = this.completedContent.get(
                            annotation.parentContentId,
                        )
                        return id ? [id] : []
                    }),
                ),
            ],
        })
        for (const annotation of annotations) {
            const resolvedId = this.completedContent.get(
                annotation.parentContentId,
            )
            if (resolvedId && ownedMappedParentIds.has(resolvedId))
                resolvedContentIds.set(annotation.parentContentId, resolvedId)
        }
        const annotationsWithParents = annotations.filter((annotation) =>
            resolvedContentIds.has(annotation.parentContentId),
        )
        const missingParents = annotations.filter(
            (annotation) => !resolvedContentIds.has(annotation.parentContentId),
        ).length
        const eligibleAnnotationIds = new Set(
            annotationsWithParents.map((annotation) => annotation.id),
        )
        const eligibleAnnotationTagRelationships =
            repairProjection.annotationTagRelationships.filter((relationship) =>
                eligibleAnnotationIds.has(relationship.annotationId),
            )
        const eligibleTagIds = new Set(
            eligibleAnnotationTagRelationships.map(
                (relationship) => relationship.tagId,
            ),
        )
        const eligibleRepairProjection: MemexV1Projection = {
            ...repairProjection,
            annotations: annotationsWithParents,
            tags: repairProjection.tags.filter((tag) =>
                eligibleTagIds.has(tag.id),
            ),
            annotationTagRelationships: eligibleAnnotationTagRelationships,
        }
        const images = new Set(
            annotationsWithParents.flatMap((annotation) =>
                (annotation.images ?? []).map((image) => image.id),
            ),
        ).size
        const screenshotSelectors = new Set(
            annotationsWithParents.flatMap((annotation) =>
                (annotation.images ?? []).flatMap((image) =>
                    image.selectorId ? [image.selectorId] : [],
                ),
            ),
        ).size
        if (options.dryRun)
            return {
                projected: annotations.length,
                repaired: 0,
                deletedEmpty: 0,
                notYetImported: annotations.filter(
                    (annotation) => !existingAnnotationIds.has(annotation.id),
                ).length,
                retries: 0,
                dryRun: true,
                images,
                screenshotSelectors,
                missingParents,
            }
        const resolvedTagIds = await this.persistTags(
            run,
            eligibleRepairProjection,
            null,
        )
        let pendingProjection = eligibleRepairProjection
        let failures: AnnotationPersistenceFailure[] = []
        let retries = 0
        for (let attempt = 0; attempt < 3; attempt += 1) {
            failures = await this.persistAnnotations(
                run,
                pendingProjection,
                resolvedTagIds,
                resolvedContentIds,
                null,
                { continueOnError: true, persistProgress: true },
            )
            if (failures.length === 0) break
            retries += 1
            const failedIds = new Set(
                failures.map((failure) => failure.annotationId),
            )
            pendingProjection = {
                ...eligibleRepairProjection,
                annotations: eligibleRepairProjection.annotations.filter(
                    (annotation) => failedIds.has(annotation.id),
                ),
                annotationTagRelationships:
                    eligibleRepairProjection.annotationTagRelationships.filter(
                        (relationship) =>
                            failedIds.has(relationship.annotationId),
                    ),
            }
        }
        if (failures.length > 0) {
            throw new Error(
                `Failed to repair ${failures.length} annotations after retries: ${failures
                    .slice(0, 5)
                    .map(
                        (failure) =>
                            `${failure.annotationId}: ${failure.message}`,
                    )
                    .join('; ')}`,
            )
        }

        let deletedEmpty = 0
        const deletedEmptyContentIds: string[] = []
        for (const skipped of options.imagesOnly
            ? []
            : projection.skippedAnnotationIds) {
            if (!existingAnnotationIds.has(skipped.annotationId)) continue
            await this.backendContext.storage.pageInteractions.deleteAnnotationByContentId(
                skipped.annotationId,
                { user_id: run.destination_user_id },
            )
            deletedEmptyContentIds.push(skipped.annotationId)
            if (skipped.selectorId) {
                await this.backendContext.storage.pageInteractions.deleteSelectorByContentId(
                    skipped.selectorId,
                    { user_id: run.destination_user_id },
                )
                deletedEmptyContentIds.push(skipped.selectorId)
            }
            deletedEmpty += 1
        }
        if (deletedEmptyContentIds.length > 0) {
            const syncDeps = this.createFunctionDeps(run.destination_user_id)
            const uniqueDeletedContentIds = [...new Set(deletedEmptyContentIds)]
            try {
                for (const contentId of uniqueDeletedContentIds) {
                    await syncDeps.searchWorkflow.deleteSearchContentPoints({
                        deps: syncDeps,
                        contentId,
                    })
                }
            } catch (syncError) {
                this.backendSentry.captureException(syncError, {
                    context:
                        'memex-v1-migration:repair-delete-empty-annotations:qdrant-sync',
                    extras: {
                        runId: run.id,
                        userId: run.destination_user_id,
                        contentCount: uniqueDeletedContentIds.length,
                    },
                })
                throw syncError
            }
        }

        return {
            projected: annotations.length,
            repaired: annotationsWithParents.length,
            deletedEmpty,
            notYetImported: 0,
            retries,
            dryRun: false,
            images,
            screenshotSelectors,
            missingParents,
        }
    }

    private async runMigration(
        run: MigrationRun,
        workerId: string,
    ): Promise<void> {
        if (run.stage === 'v1_content_processing') {
            // The queue owns item processing at this stage. Avoid loading every
            // request payload just to decide whether the queue is still pending.
            const summary = await this.progressStorage.getSummary(run.id)
            if (summary.some((row) => Number(row.pending) > 0)) {
                await this.deferForContentProcessing(run.id)
                return
            }
        }

        await this.loadProgress(run.id)
        const contentStagingWasInterrupted = run.stage === 'v1_content_staging'
        const contentProgress = this.contentManifestProgress()
        if (contentStagingWasInterrupted || contentProgress.total === 0) {
            await this.updateRun(run.id, {
                status: 'running',
                stage: 'v1_source_read',
                started_at: run.started_at ?? new Date().toISOString(),
                failure_code: null,
            })
            const snapshot = await this.source.readSnapshot(
                run.legacy_firebase_uid,
            )
            await this.renewLease(run.id, workerId)
            await this.updateRun(run.id, { stage: 'v1_projecting' })
            const projection = await projectMemexV1Snapshot({
                snapshot,
                destinationUserId: run.destination_user_id,
            })
            if (projection.content.length === 0) {
                throw new Error(
                    'V1 source contains no resolvable saved content',
                )
            }
            await this.updateRun(run.id, { stage: 'v1_content_staging' })
            await this.stageContentRequests(run, projection, workerId)
            await this.deferForContentProcessing(run.id)
            return
        }

        if (contentProgress.pending > 0) {
            await this.deferForContentProcessing(run.id)
            return
        }

        await this.updateRun(run.id, { stage: 'v1_relationship_source_read' })
        const snapshot = await this.source.readSnapshot(run.legacy_firebase_uid)
        await this.renewLease(run.id, workerId)
        const projection = await projectMemexV1Snapshot({
            snapshot,
            destinationUserId: run.destination_user_id,
        })
        const resolvedContentIds = this.completedContent
        await this.updateRun(run.id, { stage: 'v1_tags' })
        const tagIds = await this.persistTags(run, projection, workerId)
        await this.updateRun(run.id, { stage: 'v1_annotations' })
        await this.persistAnnotations(
            run,
            projection,
            tagIds,
            resolvedContentIds,
            workerId,
        )
        await this.updateRun(run.id, { stage: 'v1_content_tags' })
        await this.persistContentTagRelationships(
            run,
            projection,
            tagIds,
            resolvedContentIds,
            workerId,
        )
        await this.loadProgress(run.id)
        const summary = await this.progressStorage.getSummary(run.id)
        if (summary.some((row) => row.pending > 0)) {
            throw new ContentProcessingPendingError(
                'Migration items are still processing',
                run.id,
                'indexing',
                60_000,
            )
        }
        if (this.itemFailures.size > 0) {
            await this.persistProgress(run.id)
        }
        const failedItemsByKind = Object.fromEntries(
            summary
                .filter((row) => row.failed > 0)
                .map((row) => [row.item_kind, Number(row.failed)]),
        )
        const failedItemCount = Object.values(failedItemsByKind).reduce(
            (total, count) => total + count,
            0,
        )
        await this.updateRun(run.id, {
            status: 'completed',
            stage: 'completed',
            completed_at: new Date().toISOString(),
            failed_at: null,
            consecutive_failures: 0,
            lease_owner: null,
            lease_expires_at: null,
            failure_code: null,
            failure_metadata: {
                source_project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
                source_read_counts: projection.sourceReadCounts,
                projected_counts: {
                    content: projection.content.length,
                    tags: projection.tags.length,
                    annotations: projection.annotations.length,
                },
                item_failures: {
                    total: failedItemCount,
                    by_kind: failedItemsByKind,
                },
                skipped: projection.skipped,
            },
        })
    }

    async runBatch(batchSize = 1): Promise<MemexV1WorkerResult> {
        const workerId = randomUUID()
        const { data, error } = await this.db.rpc(
            'claim_user_data_migration_runs',
            {
                p_lease_owner: workerId,
                p_limit: Math.max(1, Math.min(batchSize, 5)),
                p_lease_seconds: 600,
            },
        )
        if (error) throw error
        const runs = (data ?? []) as MigrationRun[]
        let advanced = 0
        let failed = 0
        for (const run of runs) {
            this.activeLease = { runId: run.id, workerId }
            this.leaseError = null
            let heartbeat = Promise.resolve()
            const heartbeatTimer = setInterval(() => {
                heartbeat = heartbeat
                    .then(async () => {
                        await this.renewLease(run.id, workerId)
                        await this.persistProgress(run.id)
                    })
                    .catch((error: unknown) => {
                        this.leaseError = error
                        if (!(error instanceof MigrationLeaseLostError)) {
                            this.backendSentry.captureException(
                                error instanceof Error
                                    ? error
                                    : new Error(
                                          getMigrationErrorMessage(error),
                                      ),
                                {
                                    context: 'memex-v1-migration.heartbeat',
                                    extras: { runId: run.id },
                                },
                            )
                        }
                    })
            }, 30_000)
            try {
                await this.runMigration(run, workerId)
                advanced += 1
            } catch (error) {
                if (
                    error instanceof MigrationLeaseLostError ||
                    this.leaseError
                ) {
                    this.backendContext.services.logger.warn(
                        '[user-data-migration-worker] stopped run because its lease was lost or paused',
                        { runId: run.id },
                    )
                    continue
                }
                if (error instanceof ContentProcessingPendingError) {
                    await this.updateRun(run.id, {
                        stage: 'retry_wait',
                        next_attempt_at: new Date(
                            Date.now() + 60_000,
                        ).toISOString(),
                        lease_owner: null,
                        lease_expires_at: null,
                    })
                    continue
                }
                failed += 1
                const normalizedError =
                    error instanceof Error
                        ? error
                        : new Error(getMigrationErrorMessage(error))
                this.backendSentry.captureException(normalizedError, {
                    context: 'memex-v1-migration.worker-run',
                    extras: {
                        runId: run.id,
                        destinationUserId: run.destination_user_id,
                        legacyFirebaseUid: run.legacy_firebase_uid,
                    },
                })
                const failureCount = run.consecutive_failures + 1
                const terminal = failureCount >= 10
                await this.updateRun(run.id, {
                    status: terminal ? 'failed' : 'running',
                    stage: terminal ? 'failed' : 'retry_wait',
                    consecutive_failures: failureCount,
                    next_attempt_at: new Date(
                        Date.now() + retryDelayMilliseconds(failureCount),
                    ).toISOString(),
                    lease_owner: null,
                    lease_expires_at: null,
                    failed_at: terminal ? new Date().toISOString() : null,
                    failure_code: terminal
                        ? 'V1_MIGRATION_FAILED'
                        : 'V1_MIGRATION_RETRY',
                    failure_metadata: {
                        support_message: normalizedError.message.slice(0, 500),
                    },
                })
            } finally {
                clearInterval(heartbeatTimer)
                await heartbeat
                this.activeLease = null
                this.leaseError = null
            }
        }
        return { claimed: runs.length, advanced, failed }
    }
}
