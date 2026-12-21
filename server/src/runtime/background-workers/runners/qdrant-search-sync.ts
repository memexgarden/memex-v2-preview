import { backendLogger } from '../../core/backend-logger'
import { getEnv } from '../../../utils/env'
import {
    BackendSentryService,
    type BackendSentryCaptureOptions,
} from '../../../features/error-handling/services/sentry'
import { QdrantNamedEntitiesSyncLogic } from '../../../features/named-entities/logic/qdrant-named-entities-sync-logic'
import { QdrantNamedEntitiesSyncStorage } from '../../../features/named-entities/storage/qdrant-named-entities-sync-storage'
import { DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION } from '../../../features/named-entities/storage/qdrant-named-entities-storage'
import { createQdrantNamedEntitiesStorage } from '../../../storage'
import { QdrantSearchSyncLogic } from '../../../features/search/logic/qdrant-search-sync-logic'
import { QdrantSearchSyncStorage } from '../../../features/search/storage/qdrant-search-sync-storage'
import { QdrantSearchStorage } from '../../../features/search/storage/qdrant-search-storage'
import {
    createWorkerDatabaseClient,
    getRequiredEnv as required,
} from '../dependencies'
import { getWorkerPayload, type BackgroundWorkerRunnerOptions } from '../types'

function parseOptionalNumber(value: unknown): number | undefined {
    if (typeof value === 'number') return value
    if (typeof value === 'string' && value.trim().length > 0) {
        return Number(value)
    }
    return undefined
}

export function createQdrantSearchSyncRunner(
    options: BackgroundWorkerRunnerOptions = {},
) {
    const { activity } = options
    const db = createWorkerDatabaseClient()
    const endpoint = required('QDRANT_URL')
    const apiKey = required('QDRANT_API_KEY')
    const backendSentry = new BackendSentryService({
        dsn: getEnv('SENTRY_DSN'),
        isEnabled: () =>
            Boolean(getEnv('SENTRY_DSN')) && process.env.NODE_ENV !== 'test',
        getEnvironment: () => process.env.NODE_ENV || 'production',
    })
    const captureBackendSentryException = (
        error: unknown,
        captureOptions: BackendSentryCaptureOptions,
    ) => {
        backendSentry.captureException(error, captureOptions)
    }
    const logic = new QdrantSearchSyncLogic({
        services: {},
        storage: {
            searchQdrantSync: new QdrantSearchSyncStorage(db),
            searchQdrant: new QdrantSearchStorage({
                endpoint,
                apiKey,
                collection: required('QDRANT_COLLECTION'),
                timeoutMs: 120_000,
            }),
        },
    })
    const namedEntitiesSync = new QdrantNamedEntitiesSyncLogic({
        storage: new QdrantNamedEntitiesSyncStorage(db),
        qdrant: createQdrantNamedEntitiesStorage({
            endpoint,
            apiKey,
            collection:
                process.env.QDRANT_NAMED_ENTITIES_COLLECTION?.trim() ||
                DEFAULT_QDRANT_NAMED_ENTITIES_COLLECTION,
            timeoutMs: 120_000,
        }),
        captureBackendSentryException,
    })
    const batchSize = Number(process.env.QDRANT_SYNC_BATCH_SIZE ?? 10)
    const concurrency = Number(process.env.QDRANT_SYNC_CONCURRENCY ?? 10)
    if (
        !Number.isInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > 100 ||
        !Number.isInteger(concurrency) ||
        concurrency < 1 ||
        concurrency > 100
    ) {
        throw new Error(
            'QDRANT_SYNC_BATCH_SIZE and QDRANT_SYNC_CONCURRENCY must be 1-100',
        )
    }
    const snapshotsEnabled = process.env.QDRANT_SNAPSHOTS_ENABLED === 'true'
    const snapshotIntervalMs = Number(
        process.env.QDRANT_SNAPSHOT_INTERVAL_MS ?? 86_400_000,
    )
    const snapshotRetention = Number(process.env.QDRANT_SNAPSHOT_RETENTION ?? 7)
    if (
        !Number.isFinite(snapshotIntervalMs) ||
        snapshotIntervalMs < 60_000 ||
        !Number.isInteger(snapshotRetention) ||
        snapshotRetention < 1 ||
        snapshotRetention > 100
    ) {
        throw new Error('Invalid Qdrant snapshot schedule')
    }
    let snapshotTimer: ReturnType<typeof setInterval> | null = null
    let inFlight: ReturnType<QdrantSearchSyncLogic['drain']> | null = null
    let backfillInFlight: ReturnType<
        QdrantSearchSyncLogic['runBackfill']
    > | null = null
    let monitorInFlight: ReturnType<QdrantSearchSyncLogic['health']> | null =
        null
    let snapshotInFlight: ReturnType<
        QdrantSearchSyncLogic['maintainSnapshots']
    > | null = null
    let namedEntitiesDrainInFlight: ReturnType<
        QdrantNamedEntitiesSyncLogic['drainQueue']
    > | null = null
    let namedEntitiesDrainRequested = false
    let namedEntitiesBackfillInFlight: ReturnType<
        QdrantNamedEntitiesSyncLogic['backfill']
    > | null = null
    let stopping = false
    let lastProgressAt = 0
    const drain = () => {
        if (inFlight) return inFlight
        const finishCheck = activity?.beginWorkCheck('qdrant-search-sync')
        let didWork = false
        inFlight = logic
            .drain({
                limit: batchSize,
                concurrency,
                refill: true,
                shouldStop: () => stopping,
                onProgress: (progress) => {
                    if (
                        progress.active > 0 ||
                        progress.claimed > 0 ||
                        progress.completed > 0 ||
                        progress.superseded > 0 ||
                        progress.failed > 0
                    ) {
                        didWork = true
                        activity?.noteWorkActivity('qdrant-search-sync')
                    }
                    if (Date.now() - lastProgressAt < 5000) return
                    lastProgressAt = Date.now()
                    backendLogger.info('[qdrant-search-sync-progress]', {
                        ...progress,
                        capacity: concurrency,
                    })
                },
            })
            .then((result) => {
                if (result.claimed) {
                    didWork = true
                    backendLogger.info('[qdrant-search-sync]', { ...result })
                }
                return result
            })
            .finally(() => {
                inFlight = null
                finishCheck?.({ didWork, hasPendingWork: false })
            })
        return inFlight
    }
    const drainUntilSettled = async () => {
        if (inFlight) {
            await inFlight
            if (stopping) {
                return {
                    claimed: 0,
                    completed: 0,
                    superseded: 0,
                    failed: 0,
                    errors: [],
                }
            }
        }
        return drain()
    }
    const runBackfill = (payload: Record<string, unknown>) => {
        if (backfillInFlight) {
            return Promise.resolve({
                ok: true as const,
                skipped: true as const,
                reason: 'already-running' as const,
            })
        }
        const limit = parseOptionalNumber(payload.limit)
        const input = {
            userId:
                typeof payload.userId === 'string' ? payload.userId : undefined,
            fullCorpus:
                typeof payload.fullCorpus === 'boolean'
                    ? payload.fullCorpus
                    : undefined,
            restart:
                typeof payload.restart === 'boolean'
                    ? payload.restart
                    : undefined,
            limit,
        }
        const finishCheck = activity?.beginWorkCheck(
            'qdrant-search-sync:backfill',
        )
        let didWork = false
        backfillInFlight = logic
            .runBackfill(input, {
                shouldStop: () => stopping,
                drain: drainUntilSettled,
                onPage: (progress) => {
                    didWork = true
                    activity?.noteWorkActivity('qdrant-search-sync')
                    backendLogger.info('[qdrant-search-backfill]', {
                        ...progress,
                    })
                },
                onDrain: () => {
                    didWork = true
                },
            })
            .finally(() => {
                backfillInFlight = null
                finishCheck?.({ didWork, hasPendingWork: false })
            })
        return backfillInFlight
    }
    const drainNamedEntities = (reason: string) => {
        if (namedEntitiesDrainInFlight) {
            namedEntitiesDrainRequested = true
            return namedEntitiesDrainInFlight
        }
        const finishCheck = activity?.beginWorkCheck(
            'qdrant-search-sync:named-entities',
        )
        let didWork = false
        namedEntitiesDrainInFlight = namedEntitiesSync
            .drainQueue({
                shouldStop: () => stopping,
            })
            .then((result) => {
                if (result.processed > 0) {
                    didWork = true
                    backendLogger.info('[qdrant-named-entities-sync]', {
                        reason,
                        ...result,
                    })
                }
                return result
            })
            .finally(() => {
                namedEntitiesDrainInFlight = null
                const shouldReschedule =
                    namedEntitiesDrainRequested && !stopping
                finishCheck?.({
                    didWork,
                    hasPendingWork: shouldReschedule,
                })
                if (shouldReschedule) {
                    namedEntitiesDrainRequested = false
                    void drainNamedEntities('requested-while-running').catch(
                        (error) =>
                            backendLogger.error(
                                '[qdrant-named-entities-sync]',
                                { error },
                            ),
                    )
                }
            })
        return namedEntitiesDrainInFlight
    }
    const backfillNamedEntities = (payload: Record<string, unknown>) => {
        if (namedEntitiesBackfillInFlight) {
            return Promise.resolve({
                ok: true as const,
                skipped: true as const,
                reason: 'already-running' as const,
            })
        }
        const finishCheck = activity?.beginWorkCheck(
            'qdrant-search-sync:named-entities-backfill',
        )
        namedEntitiesBackfillInFlight = namedEntitiesSync
            .backfill({
                pageSize: parseOptionalNumber(payload.pageSize),
                cursor:
                    payload.cursor === null
                        ? null
                        : typeof payload.cursor === 'string'
                          ? payload.cursor
                          : undefined,
                restart:
                    typeof payload.restart === 'boolean'
                        ? payload.restart
                        : undefined,
                maxPages: parseOptionalNumber(payload.maxPages),
                pruneStale:
                    typeof payload.pruneStale === 'boolean'
                        ? payload.pruneStale
                        : undefined,
                force:
                    typeof payload.force === 'boolean'
                        ? payload.force
                        : undefined,
                shouldStop: () => stopping,
            })
            .then((result) => {
                backendLogger.info('[qdrant-named-entities-backfill]', {
                    ...result,
                })
                return result
            })
            .finally(() => {
                namedEntitiesBackfillInFlight = null
                finishCheck?.({ didWork: true, hasPendingWork: false })
            })
        return namedEntitiesBackfillInFlight
    }
    const monitor = () => {
        if (monitorInFlight) return monitorInFlight
        monitorInFlight = logic
            .health()
            .then((health) => {
                if (health.ok) {
                    backendLogger.info('[qdrant-search-health]', { ...health })
                } else {
                    backendLogger.error('[qdrant-search-health]', { ...health })
                }
                return health
            })
            .finally(() => {
                monitorInFlight = null
            })
        return monitorInFlight
    }
    const snapshot = () => {
        if (snapshotInFlight) return snapshotInFlight
        const finishCheck = activity?.beginWorkCheck(
            'qdrant-search-sync:snapshots',
        )
        let didWork = false
        snapshotInFlight = logic
            .maintainSnapshots({
                retention: snapshotRetention,
                intervalMs: snapshotIntervalMs,
            })
            .then((result) => {
                if (
                    Boolean(result.created) ||
                    (Array.isArray(result.deleted) && result.deleted.length > 0)
                ) {
                    didWork = true
                }
                backendLogger.info('[qdrant-search-snapshots]', { ...result })
                return result
            })
            .finally(() => {
                snapshotInFlight = null
                finishCheck?.({ didWork, hasPendingWork: false })
            })
        return snapshotInFlight
    }
    return {
        async start() {
            stopping = false
            await logic.initializeTarget()
            await namedEntitiesSync.initialize()
            if (snapshotsEnabled) {
                void snapshot().catch((error) =>
                    backendLogger.error('[qdrant-search-snapshots]', { error }),
                )
                snapshotTimer = setInterval(
                    () => {
                        void snapshot().catch((error) =>
                            backendLogger.error('[qdrant-search-snapshots]', {
                                error,
                            }),
                        )
                    },
                    Math.min(snapshotIntervalMs, 3_600_000),
                )
            }
        },
        async run(rawPayload: unknown = {}) {
            const payload = getWorkerPayload(rawPayload)
            if (payload.action === 'status') return logic.status()
            if (payload.action === 'health') return monitor()
            if (payload.action === 'snapshot') {
                if (!snapshotsEnabled) {
                    throw new Error('Qdrant snapshots are disabled')
                }
                return snapshot()
            }
            if (payload.action === 'backfill') return runBackfill(payload)
            if (payload.action === 'backfill-named-entities') {
                return backfillNamedEntities(payload)
            }
            if (payload.action === 'sync-named-entities') {
                return drainNamedEntities('manual')
            }
            if (payload.action === 'named-entities-status') {
                return namedEntitiesSync.status()
            }
            if (payload.action === 'recover') {
                if (typeof payload.claimId !== 'string')
                    throw new Error('Qdrant recovery claimId is required')
                return logic.recover({
                    claimId: payload.claimId,
                    writersStopped: payload.writersStopped === true,
                })
            }
            if (payload.action && payload.action !== 'drain') {
                throw new Error('Unknown Qdrant sync action')
            }
            return drain()
        },
        async stop() {
            stopping = true
            if (snapshotTimer) clearInterval(snapshotTimer)
            snapshotTimer = null
            await Promise.allSettled([
                inFlight,
                backfillInFlight,
                monitorInFlight,
                snapshotInFlight,
                namedEntitiesDrainInFlight,
                namedEntitiesBackfillInFlight,
            ])
        },
    }
}
