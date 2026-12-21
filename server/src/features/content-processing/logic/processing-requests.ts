import type { CommonJson } from '@app/common/storage/database-client-types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { getErrorMessage } from '../../../functions/utils/error-message'
import type {
    ContentProcessingPayloadIdentity,
    ContentProcessingRequestRow,
    ContentProcessingRequestUpdate,
    ContentProcessingStageAttemptsColumn,
} from '../storage'
import { ContentProcessingPendingError } from '../types'

export { ContentProcessingPendingError } from '../types'
export type {
    ContentProcessingRequestRow,
    ContentProcessingRetryPayload,
} from '../types'

export type ContentProcessingStage =
    | 'fetch'
    | 'enrichment'
    | 'indexing'
    | 'auto_tagging'
export type ContentProcessingStageStatus =
    | 'pending'
    | 'running'
    | 'completed'
    | 'failed'
    | 'skipped'

export type ContentProcessingOverallStatus =
    | 'queued'
    | 'running'
    | 'completed'
    | 'failed'

export type ContentProcessingProgressSummary = {
    total: number
    queued: number
    running: number
    completed: number
    failed: number
    percent: number
}

type StageColumns = {
    status: keyof ContentProcessingRequestUpdate
    attempts: ContentProcessingStageAttemptsColumn
    error: keyof ContentProcessingRequestUpdate
    startedAt: keyof ContentProcessingRequestUpdate
    finishedAt: keyof ContentProcessingRequestUpdate
}

const STAGE_COLUMNS: Record<ContentProcessingStage, StageColumns> = {
    fetch: {
        status: 'fetch_status',
        attempts: 'fetch_attempts',
        error: 'fetch_error',
        startedAt: 'fetch_started_at',
        finishedAt: 'fetch_finished_at',
    },
    enrichment: {
        status: 'enrichment_status',
        attempts: 'enrichment_attempts',
        error: 'enrichment_error',
        startedAt: 'enrichment_started_at',
        finishedAt: 'enrichment_finished_at',
    },
    indexing: {
        status: 'indexing_status',
        attempts: 'indexing_attempts',
        error: 'indexing_error',
        startedAt: 'indexing_started_at',
        finishedAt: 'indexing_finished_at',
    },
    auto_tagging: {
        status: 'auto_tagging_status',
        attempts: 'auto_tagging_attempts',
        error: 'auto_tagging_error',
        startedAt: 'auto_tagging_started_at',
        finishedAt: 'auto_tagging_finished_at',
    },
}

const DEFAULT_STAGE_WAIT_TIMEOUT_MS = 6 * 60 * 1000
const DEFAULT_STAGE_WAIT_POLL_INTERVAL_MS = 250

function shouldSkipAutoTaggingForContentType(
    contentType?: string | null,
): boolean {
    return contentType === 'selector'
}

function toCommonJson(value: unknown): CommonJson {
    return value as CommonJson
}

function stableJsonValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(stableJsonValue)
    }
    if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>
        return Object.fromEntries(
            Object.keys(record)
                .sort()
                .map((key) => [key, stableJsonValue(record[key])]),
        )
    }

    return value
}

function stableJsonStringify(value: unknown): string {
    return JSON.stringify(stableJsonValue(value))
}

function bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes)
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
}

async function hashContentProcessingPayload(params: {
    userId: string | null
    payload: unknown
}): Promise<string> {
    const subtleCrypto = globalThis.crypto?.subtle
    if (!subtleCrypto) {
        throw new Error('crypto.subtle is not available for payload hashing')
    }

    const serializedPayload = stableJsonStringify(params.payload)
    const payloadHashInput = `${params.userId ?? 'anonymous'}:${serializedPayload}`
    const digest = await subtleCrypto.digest(
        'SHA-256',
        new TextEncoder().encode(payloadHashInput),
    )
    return bytesToHex(new Uint8Array(digest))
}

function nowIso(): string {
    return new Date().toISOString()
}

function isProcessingStage(value: unknown): value is ContentProcessingStage {
    return (
        value === 'fetch' ||
        value === 'enrichment' ||
        value === 'indexing' ||
        value === 'auto_tagging'
    )
}

function getStageStatus(
    row: Pick<
        ContentProcessingRequestRow,
        | 'fetch_status'
        | 'enrichment_status'
        | 'indexing_status'
        | 'auto_tagging_status'
    >,
    stage: ContentProcessingStage,
): ContentProcessingStageStatus {
    if (stage === 'fetch') {
        return row.fetch_status as ContentProcessingStageStatus
    }
    if (stage === 'enrichment') {
        return row.enrichment_status as ContentProcessingStageStatus
    }
    if (stage === 'indexing') {
        return row.indexing_status as ContentProcessingStageStatus
    }
    return row.auto_tagging_status as ContentProcessingStageStatus
}

type ContentProcessingStorageDeps = {
    storage: Pick<FunctionHandlerDeps['storage'], 'contentProcessing'>
}

export async function reconcileContentProcessingRequest(params: {
    deps: ContentProcessingStorageDeps
    requestId?: string
}): Promise<void> {
    if (!params.requestId) {
        return
    }

    await params.deps.storage.contentProcessing.updateLockedRequest({
        requestId: params.requestId,
        reconcile: true,
    })
}

export async function createContentProcessingRequest(params: {
    deps: ContentProcessingStorageDeps & Pick<FunctionHandlerDeps, 'userId'>
    payload: unknown
    source?: string
    parentRequestId?: string | null
    userId?: string | null
    contentEntityId?: string | null
    contentType?: string | null
    status?: ContentProcessingOverallStatus
    currentStage?: ContentProcessingStage | 'completed'
    resultPayload?: Record<string, unknown>
    skipAutoTagging?: boolean
    skipAutoTaggingReason?: string
    retryFailedMatchingPayload?: boolean
    migration?: {
        runId: string
        itemId: string
        itemKind: string
    }
}): Promise<{ id: string; retried?: boolean }> {
    const status = params.status ?? 'running'
    const source = params.source ?? 'save-content-entity'
    const userId =
        params.userId !== undefined
            ? params.userId
            : (params.deps.userId ?? null)
    const contentTypeSkipsAutoTagging = shouldSkipAutoTaggingForContentType(
        params.contentType,
    )
    const shouldSkipAutoTagging =
        contentTypeSkipsAutoTagging || params.skipAutoTagging === true
    const autoTaggingSkipReason =
        params.skipAutoTaggingReason ??
        (contentTypeSkipsAutoTagging
            ? 'selector-content'
            : 'request-created-with-auto-tagging-skipped')
    const resultPayload = {
        ...(params.resultPayload ?? {}),
        ...(shouldSkipAutoTagging
            ? {
                  autoTagging: {
                      skipped: true,
                      reason: autoTaggingSkipReason,
                  },
              }
            : {}),
    }
    const originalPayloadHash = await hashContentProcessingPayload({
        userId,
        payload: params.payload,
    })
    if (
        params.retryFailedMatchingPayload &&
        status === 'running' &&
        params.parentRequestId == null
    ) {
        const retryRequest = await retryFailedContentProcessingRequest({
            deps: params.deps,
            source,
            userId,
            payload: params.payload,
            originalPayloadHash,
            contentEntityId: params.contentEntityId ?? null,
            contentType: params.contentType ?? null,
            currentStage: params.currentStage ?? 'fetch',
            resultPayload,
            shouldSkipAutoTagging,
        })
        if (retryRequest) {
            return { ...retryRequest, retried: true }
        }
    }

    return params.deps.storage.contentProcessing.insertRequest({
        ...(params.migration
            ? {
                  migration_run_id: params.migration.runId,
                  migration_item_id: params.migration.itemId,
                  migration_item_kind: params.migration.itemKind,
              }
            : {}),
        parent_request_id: params.parentRequestId ?? null,
        source,
        user_id: userId,
        content_entity_id: params.contentEntityId ?? null,
        content_type: params.contentType ?? null,
        original_payload: toCommonJson(params.payload),
        original_payload_hash: originalPayloadHash,
        result_payload: toCommonJson(resultPayload),
        current_stage: params.currentStage ?? 'fetch',
        overall_status: status,
        fetch_status: status === 'queued' ? 'pending' : 'running',
        fetch_attempts: status === 'queued' ? 0 : 1,
        fetch_started_at: status === 'queued' ? null : nowIso(),
        ...(shouldSkipAutoTagging
            ? {
                  auto_tagging_status: 'skipped',
                  auto_tagging_finished_at: nowIso(),
              }
            : {}),
    })
}

/**
 * A new save of an item whose earlier save failed reuses that failed request:
 * it counts one more fetch attempt and stores the new payload, instead of
 * adding a row for each attempt.
 */
async function retryFailedContentProcessingRequest(params: {
    deps: ContentProcessingStorageDeps
    source: string
    userId: string | null
    payload: unknown
    originalPayloadHash: string
    contentEntityId: string | null
    contentType: string | null
    currentStage: ContentProcessingStage | 'completed'
    resultPayload: Record<string, unknown>
    shouldSkipAutoTagging: boolean
}): Promise<{ id: string } | null> {
    const existing =
        await params.deps.storage.contentProcessing.findFailedRetryCandidate({
            source: params.source,
            userId: params.userId,
            identity: getContentProcessingPayloadIdentity(params.payload),
            originalPayloadHash: params.originalPayloadHash,
        })
    if (!existing) {
        return null
    }

    // Null when another save of this item restarted the request first.
    return restartFailedContentProcessingRequest({
        deps: params.deps,
        requestId: existing.id,
        fetchAttempts: existing.fetch_attempts,
        originalPayload: {
            payload: params.payload,
            hash: params.originalPayloadHash,
        },
        contentEntityId: params.contentEntityId,
        contentType: params.contentType,
        currentStage: params.currentStage,
        resultPayload: params.resultPayload,
        shouldSkipAutoTagging: params.shouldSkipAutoTagging,
    })
}

export async function restartFailedContentProcessingRequestById(params: {
    deps: FunctionHandlerDeps
    request: ContentProcessingRequestRow
    userId: string
    shouldSkipAutoTagging: boolean
}): Promise<void> {
    const { request } = params
    if (
        request.user_id !== params.userId ||
        request.source !== 'save-content-entity' ||
        request.parent_request_id != null ||
        request.overall_status !== 'failed' ||
        request.current_stage !== 'fetch' ||
        request.fetch_status !== 'failed' ||
        request.last_error_stage !== 'fetch'
    ) {
        throw new Error('Failed save request is no longer retryable')
    }

    const restarted = await restartFailedContentProcessingRequest({
        deps: params.deps,
        requestId: request.id,
        fetchAttempts: request.fetch_attempts,
        contentEntityId: null,
        contentType: null,
        currentStage: 'fetch',
        resultPayload: {},
        shouldSkipAutoTagging: params.shouldSkipAutoTagging,
    })
    if (!restarted) {
        throw new Error('Failed save request is no longer retryable')
    }
}

/**
 * The item a save payload is about: its type and its URL, external id or id,
 * in that order. A payload without any of them has no identity, and only an
 * identical payload counts as the same save.
 */
function getContentProcessingPayloadIdentity(
    payload: unknown,
): ContentProcessingPayloadIdentity | null {
    const data =
        payload != null &&
        typeof payload === 'object' &&
        !Array.isArray(payload)
            ? (payload as { data?: unknown }).data
            : null
    if (data == null || typeof data !== 'object' || Array.isArray(data)) {
        return null
    }
    const fields = data as Record<string, unknown>
    const type =
        typeof fields.type === 'string' && fields.type.length > 0
            ? fields.type
            : null
    for (const field of ['url', 'external_id', 'id'] as const) {
        const value = fields[field]
        if (typeof value === 'string' && value.length > 0) {
            return { type, field, value }
        }
    }
    return null
}

async function restartFailedContentProcessingRequest(params: {
    deps: ContentProcessingStorageDeps
    requestId: string
    fetchAttempts: number
    originalPayload?: { payload: unknown; hash: string }
    contentEntityId: string | null
    contentType: string | null
    currentStage: ContentProcessingStage | 'completed'
    resultPayload: Record<string, unknown>
    shouldSkipAutoTagging: boolean
}): Promise<{ id: string } | null> {
    return params.deps.storage.contentProcessing.restartFailedFetch({
        requestId: params.requestId,
        fetchAttempts: params.fetchAttempts,
        patch: {
            ...(params.originalPayload
                ? {
                      original_payload: toCommonJson(
                          params.originalPayload.payload,
                      ),
                      original_payload_hash: params.originalPayload.hash,
                  }
                : {}),
            content_entity_id: params.contentEntityId,
            content_type: params.contentType,
            result_payload: toCommonJson(params.resultPayload),
            current_stage: params.currentStage,
            overall_status: 'running',
            fetch_status: 'running',
            fetch_attempts: params.fetchAttempts + 1,
            fetch_error: null,
            fetch_started_at: nowIso(),
            fetch_finished_at: null,
            enrichment_status: 'pending',
            enrichment_error: null,
            enrichment_started_at: null,
            enrichment_finished_at: null,
            indexing_status: 'pending',
            indexing_error: null,
            indexing_started_at: null,
            indexing_finished_at: null,
            auto_tagging_status: params.shouldSkipAutoTagging
                ? 'skipped'
                : 'pending',
            auto_tagging_error: null,
            auto_tagging_started_at: null,
            auto_tagging_finished_at: params.shouldSkipAutoTagging
                ? nowIso()
                : null,
            last_error_stage: null,
            last_error_message: null,
        },
    })
}

export async function createQueuedContentProcessingChild(params: {
    deps: FunctionHandlerDeps
    parentRequestId: string
    payload: unknown
    source: string
    userId?: string | null
    contentEntityId?: string | null
    contentType?: string | null
    resultPayload?: Record<string, unknown>
}): Promise<{ id: string; retried?: boolean }> {
    return createContentProcessingRequest({
        deps: params.deps,
        payload: params.payload,
        source: params.source,
        parentRequestId: params.parentRequestId,
        userId: params.userId,
        contentEntityId: params.contentEntityId,
        contentType: params.contentType,
        status: 'queued',
        resultPayload: params.resultPayload,
    })
}

export async function loadContentProcessingRequest(params: {
    deps: ContentProcessingStorageDeps
    requestId: string
}): Promise<ContentProcessingRequestRow | null> {
    return params.deps.storage.contentProcessing.loadRequest(params.requestId)
}

export async function findActiveContentProcessingRequest(params: {
    deps: FunctionHandlerDeps
    source: string
    contentEntityId?: string | null
    userId?: string | null
    parentRequestId?: string | null
}): Promise<ContentProcessingRequestRow | null> {
    return params.deps.storage.contentProcessing.findActiveRequest({
        source: params.source,
        contentEntityId: params.contentEntityId,
        userId: params.userId,
        parentRequestId: params.parentRequestId,
    })
}

export async function listContentProcessingChildren(params: {
    deps: FunctionHandlerDeps
    parentRequestId: string
    source?: string
}): Promise<ContentProcessingRequestRow[]> {
    return params.deps.storage.contentProcessing.listChildren({
        parentRequestId: params.parentRequestId,
        source: params.source,
    })
}

export async function patchContentProcessingRequest(params: {
    deps: ContentProcessingStorageDeps
    requestId: string
    patch: ContentProcessingRequestUpdate
}): Promise<ContentProcessingRequestRow> {
    return params.deps.storage.contentProcessing.updateRequestAndReturn(
        params.requestId,
        params.patch,
    )
}

export async function patchContentProcessingResult(params: {
    deps: ContentProcessingStorageDeps
    requestId: string
    resultPatch: Record<string, unknown>
}): Promise<void> {
    const updated =
        await params.deps.storage.contentProcessing.updateLockedRequest({
            requestId: params.requestId,
            resultPatch: toCommonJson(params.resultPatch),
        })
    if (!updated) throw new Error('Content processing request no longer exists')
}

export function summarizeContentProcessingRows(
    rows: Pick<ContentProcessingRequestRow, 'overall_status'>[],
): ContentProcessingProgressSummary {
    const summary = rows.reduce(
        (acc, row) => {
            if (row.overall_status === 'queued') acc.queued += 1
            else if (row.overall_status === 'completed') acc.completed += 1
            else if (row.overall_status === 'failed') acc.failed += 1
            else acc.running += 1
            return acc
        },
        { total: rows.length, queued: 0, running: 0, completed: 0, failed: 0 },
    )
    return {
        ...summary,
        percent:
            summary.total === 0
                ? 0
                : Math.round(
                      ((summary.completed + summary.failed) / summary.total) *
                          100,
                  ),
    }
}

export async function findActiveContentProcessingRequestForContentEntity(params: {
    deps: FunctionHandlerDeps
    contentEntityId: string
    excludeRequestId?: string
}): Promise<Pick<
    ContentProcessingRequestRow,
    'id' | 'current_stage' | 'overall_status' | 'source'
> | null> {
    return params.deps.storage.contentProcessing.findActiveRequestForContentEntity(
        {
            contentEntityId: params.contentEntityId,
            excludeRequestId: params.excludeRequestId,
        },
    )
}

export async function markContentProcessingStageRunning(params: {
    deps: ContentProcessingStorageDeps
    requestId?: string
    stage: ContentProcessingStage
}): Promise<void> {
    if (!params.requestId) {
        return
    }

    const columns = STAGE_COLUMNS[params.stage]
    const attempts =
        await params.deps.storage.contentProcessing.loadStageAttempts(
            params.requestId,
            columns.attempts,
        )
    const patch: Record<string, unknown> = {
        current_stage: params.stage,
        overall_status: 'running',
        [columns.status]: 'running',
        [columns.attempts]: attempts + 1,
        [columns.error]: null,
        [columns.startedAt]: nowIso(),
        [columns.finishedAt]: null,
        last_error_stage: null,
        last_error_message: null,
    }

    await params.deps.storage.contentProcessing.updateRequest(
        params.requestId,
        patch as ContentProcessingRequestUpdate,
    )
}

export async function markContentProcessingStageCompleted(params: {
    deps: ContentProcessingStorageDeps
    requestId?: string
    stage: ContentProcessingStage
    contentEntityId?: string | null
    contentType?: string | null
    resultPatch?: Record<string, unknown>
    completeOverall?: boolean
    preserveCurrentStage?: boolean
}): Promise<void> {
    if (!params.requestId) {
        return
    }

    const columns = STAGE_COLUMNS[params.stage]
    const patch: ContentProcessingRequestUpdate = {
        [columns.status]: 'completed',
        [columns.error]: null,
        [columns.finishedAt]: nowIso(),
        last_error_stage: null,
        last_error_message: null,
    }
    if (!params.preserveCurrentStage) {
        patch.current_stage = params.completeOverall
            ? 'completed'
            : params.stage
        patch.overall_status = params.completeOverall ? 'completed' : 'running'
    }
    if (params.contentEntityId !== undefined) {
        patch.content_entity_id = params.contentEntityId
    }
    if (params.contentType !== undefined) {
        patch.content_type = params.contentType
    }
    await params.deps.storage.contentProcessing.updateLockedRequest({
        requestId: params.requestId,
        patch,
        resultPatch: params.resultPatch && toCommonJson(params.resultPatch),
        keepFailedStatus: true,
        reconcile: !params.completeOverall,
    })
}

export async function markContentProcessingStageSkipped(params: {
    deps: ContentProcessingStorageDeps
    requestId?: string
    stage: ContentProcessingStage
    completeOverall?: boolean
    resultPatch?: Record<string, unknown>
}): Promise<void> {
    if (!params.requestId) {
        return
    }

    const columns = STAGE_COLUMNS[params.stage]
    const patch: Record<string, unknown> = {
        current_stage: params.completeOverall ? 'completed' : params.stage,
        overall_status: params.completeOverall ? 'completed' : 'running',
        [columns.status]: 'skipped',
        [columns.error]: null,
        [columns.finishedAt]: nowIso(),
    }

    await params.deps.storage.contentProcessing.updateLockedRequest({
        requestId: params.requestId,
        patch: patch as ContentProcessingRequestUpdate,
        resultPatch: params.resultPatch && toCommonJson(params.resultPatch),
        keepFailedStatus: true,
        reconcile: !params.completeOverall,
    })
}

export async function markContentProcessingPipelineCompleted(params: {
    deps: FunctionHandlerDeps
    requestId?: string
    contentEntityId?: string | null
    contentType?: string | null
    resultPatch?: Record<string, unknown>
}): Promise<void> {
    if (!params.requestId) {
        return
    }

    const patch: ContentProcessingRequestUpdate = {
        current_stage: 'completed',
        overall_status: 'completed',
        enrichment_status: 'skipped',
        enrichment_finished_at: nowIso(),
        indexing_status: 'skipped',
        indexing_finished_at: nowIso(),
        auto_tagging_status: 'skipped',
        auto_tagging_finished_at: nowIso(),
        last_error_stage: null,
        last_error_message: null,
    }

    if (params.contentEntityId !== undefined) {
        patch.content_entity_id = params.contentEntityId
    }
    if (params.contentType !== undefined) {
        patch.content_type = params.contentType
    }
    await params.deps.storage.contentProcessing.updateLockedRequest({
        requestId: params.requestId,
        patch,
        resultPatch: params.resultPatch && toCommonJson(params.resultPatch),
    })
}

// Queued and receipt-mode saves only report their outcome through this row,
// so the machine-readable code is kept next to the message for clients that
// need to react to a specific failure such as running out of credits.
function withFailureErrorCode(
    resultPatch: Record<string, unknown> | undefined,
    error: unknown,
): Record<string, unknown> {
    const errorCode =
        error != null && typeof error === 'object'
            ? (error as { errorCode?: unknown }).errorCode
            : undefined

    return {
        ...resultPatch,
        errorCode: typeof errorCode === 'string' ? errorCode : null,
    }
}

export type AiConnectionUnavailableStage = 'auto_tagging' | 'summary'

export type AiConnectionUnavailableDetails = {
    provider: string
    connectionId: string | null
}

/**
 * Provider-runtime's `connection_unavailable` failure: the AI connection a
 * task needs cannot be used and no other connected provider can take it.
 */
export function getAiConnectionUnavailableDetails(
    error: unknown,
): AiConnectionUnavailableDetails | null {
    if (error == null || typeof error !== 'object') {
        return null
    }
    const { code, provider, connectionId } = error as {
        code?: unknown
        provider?: unknown
        connectionId?: unknown
    }
    if (
        code !== 'connection_unavailable' ||
        typeof provider !== 'string' ||
        !provider
    ) {
        return null
    }
    return {
        provider,
        connectionId: typeof connectionId === 'string' ? connectionId : null,
    }
}

/**
 * Keeps which AI connection a save's auto-tagging or summary could not use in
 * `result_payload.aiConnectionUnavailable`, keyed by stage, so the saving
 * client can ask the user to reconnect that provider. Does nothing for any
 * other error. Without a request id, it uses the newest queued or running
 * request for the content entity with pending or running enrichment or indexing.
 */
export async function recordAiConnectionUnavailable(params: {
    deps: Pick<FunctionHandlerDeps, 'storage'>
    requestId?: string
    contentEntityId?: string
    stage: AiConnectionUnavailableStage
    error: unknown
}): Promise<void> {
    const details = getAiConnectionUnavailableDetails(params.error)
    if (!details) {
        return
    }
    const contentProcessing = params.deps.storage.contentProcessing
    const requestId =
        params.requestId ??
        (params.contentEntityId
            ? (
                  await contentProcessing.findActiveRequestForContentEntity({
                      contentEntityId: params.contentEntityId,
                  })
              )?.id
            : undefined)
    if (!requestId) {
        return
    }

    await contentProcessing.updateLockedRequest({
        requestId,
        aiConnectionUnavailable: toCommonJson({ [params.stage]: details }),
    })
}

/**
 * For a summary failure, which never fails a stage: records an unavailable AI
 * connection and reports a failure to record it instead of throwing.
 */
export async function recordSummaryAiConnectionUnavailable(params: {
    deps: Pick<FunctionHandlerDeps, 'storage' | 'services'>
    requestId?: string
    contentEntityId: string
    error: unknown
}): Promise<void> {
    try {
        await recordAiConnectionUnavailable({
            deps: params.deps,
            requestId: params.requestId,
            contentEntityId: params.contentEntityId,
            stage: 'summary',
            error: params.error,
        })
    } catch (recordError) {
        params.deps.services.backendSentry?.captureException(recordError, {
            context: 'content-summary:record-ai-connection-unavailable',
            extras: {
                contentEntityId: params.contentEntityId,
                processingRequestId: params.requestId,
            },
        })
    }
}

export async function markContentProcessingStageFailed(params: {
    deps: ContentProcessingStorageDeps
    requestId?: string
    stage: ContentProcessingStage
    error: unknown
    resultPatch?: Record<string, unknown>
}): Promise<void> {
    if (!params.requestId) {
        return
    }

    const message = await getErrorMessage(params.error)
    const columns = STAGE_COLUMNS[params.stage]
    const patch: Record<string, unknown> = {
        current_stage: params.stage,
        overall_status: 'failed',
        [columns.status]: 'failed',
        [columns.error]: message,
        [columns.finishedAt]: nowIso(),
        last_error_stage: params.stage,
        last_error_message: message,
    }

    await params.deps.storage.contentProcessing.updateLockedRequest({
        requestId: params.requestId,
        patch: patch as ContentProcessingRequestUpdate,
        resultPatch: toCommonJson(
            withFailureErrorCode(params.resultPatch, params.error),
        ),
    })
}

export async function markContentProcessingStageFailedAndContinue(params: {
    deps: ContentProcessingStorageDeps
    requestId?: string
    stage: ContentProcessingStage
    error: unknown
    resultPatch?: Record<string, unknown>
}): Promise<void> {
    if (!params.requestId) {
        return
    }

    const message = await getErrorMessage(params.error)
    const columns = STAGE_COLUMNS[params.stage]
    const patch: Record<string, unknown> = {
        [columns.status]: 'failed',
        [columns.error]: message,
        [columns.finishedAt]: nowIso(),
        last_error_stage: params.stage,
        last_error_message: message,
    }

    await params.deps.storage.contentProcessing.updateLockedRequest({
        requestId: params.requestId,
        patch: patch as ContentProcessingRequestUpdate,
        resultPatch: toCommonJson(
            withFailureErrorCode(params.resultPatch, params.error),
        ),
        reconcile: true,
    })
}

export async function failCurrentContentProcessingStage(params: {
    deps: ContentProcessingStorageDeps
    requestId?: string
    error: unknown
}): Promise<void> {
    if (!params.requestId) {
        return
    }

    const request = await loadContentProcessingRequest({
        deps: params.deps,
        requestId: params.requestId,
    })
    const stage = isProcessingStage(request?.current_stage)
        ? request.current_stage
        : 'fetch'

    await markContentProcessingStageFailed({
        deps: params.deps,
        requestId: params.requestId,
        stage,
        error: params.error,
    })
}

export async function waitForContentProcessingStage(params: {
    deps: FunctionHandlerDeps
    requestId?: string
    stage: ContentProcessingStage
    timeoutMs?: number
    pollIntervalMs?: number
    stopWhenCanonicalChunksReady?: boolean
}): Promise<void> {
    if (!params.requestId) {
        return
    }

    const timeoutMs = params.timeoutMs ?? DEFAULT_STAGE_WAIT_TIMEOUT_MS
    const pollIntervalMs =
        params.pollIntervalMs ?? DEFAULT_STAGE_WAIT_POLL_INTERVAL_MS
    const deadline = Date.now() + timeoutMs
    const waitForCanonicalChunks =
        params.stage === 'indexing' &&
        params.stopWhenCanonicalChunksReady === true

    while (true) {
        const data = waitForCanonicalChunks
            ? await params.deps.storage.contentProcessing.loadIndexingWaitStatus(
                  params.requestId,
              )
            : await params.deps.storage.contentProcessing.loadWaitStatus(
                  params.requestId,
              )
        if (!data) {
            throw new Error(
                `Content processing request ${params.requestId} was not found`,
            )
        }

        const status = getStageStatus(
            data as Pick<
                ContentProcessingRequestRow,
                | 'fetch_status'
                | 'enrichment_status'
                | 'indexing_status'
                | 'auto_tagging_status'
            >,
            params.stage,
        )

        if (status === 'completed' || status === 'skipped') {
            return
        }

        if ('indexing_checkpoint' in data) {
            const checkpoint = data.indexing_checkpoint as {
                indexingStartedAt?: unknown
                result?: { success?: unknown }
            } | null
            if (
                status === 'running' &&
                data.indexing_started_at != null &&
                checkpoint?.indexingStartedAt === data.indexing_started_at &&
                checkpoint?.result?.success === true
            ) {
                return
            }
        }

        if (status === 'failed' || data.overall_status === 'failed') {
            throw new Error(
                data.last_error_message ??
                    `Content processing ${params.stage} stage failed`,
            )
        }

        if (Date.now() >= deadline) {
            throw new ContentProcessingPendingError(
                `Content processing ${params.stage} stage is still pending`,
                params.requestId,
                data.current_stage,
                pollIntervalMs,
            )
        }

        await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
    }
}
