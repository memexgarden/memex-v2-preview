import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../core/logic/types'
import type {
    QdrantBackfillProgress,
    QdrantSyncClaim,
} from '../storage/qdrant-search-sync-storage'

type SyncStorageDeps = BackendLogicProps<'searchQdrant' | 'searchQdrantSync'>

type QdrantSearchSyncDeps = SyncStorageDeps & {
    storage: Required<SyncStorageDeps['storage']>
}

export class QdrantSearchSyncLogic extends Logic<QdrantSearchSyncDeps, object> {
    constructor(deps: QdrantSearchSyncDeps) {
        super({ deps, initialState: {} })
    }

    async initializeTarget(): Promise<void> {
        await this.deps.storage.searchQdrantSync.bindTarget(
            this.deps.storage.searchQdrant.getSyncTarget(),
        )
        await this.deps.storage.searchQdrant.ensureCollection()
    }

    async health(): Promise<Record<string, unknown>> {
        const checks = await Promise.allSettled([
            this.deps.storage.searchQdrantSync.status(),
            this.deps.storage.searchQdrant.getCollectionInfo(),
            this.deps.storage.searchQdrant.countPoints(),
            this.deps.storage.searchQdrant.getMemoryMetrics(),
        ])
        const names = ['queue', 'collection', 'points', 'metrics']
        const output: Record<string, unknown> = {
            checkedAt: new Date().toISOString(),
            ok: true,
        }
        const errors: string[] = []
        for (const [index, check] of checks.entries()) {
            if (check.status === 'rejected') {
                errors.push(`${names[index]}: ${String(check.reason)}`)
                continue
            }
            output[names[index] === 'metrics' ? 'memory' : names[index]] =
                check.value
        }
        const queue = checks[0].status === 'fulfilled' ? checks[0].value : null
        if (
            queue &&
            typeof queue === 'object' &&
            'oldest_pending_at' in queue
        ) {
            const oldest =
                queue.oldest_pending_at == null
                    ? NaN
                    : Date.parse(String(queue.oldest_pending_at))
            output.queueLagSeconds = Number.isFinite(oldest)
                ? Math.max(0, (Date.now() - oldest) / 1000)
                : 0
            if ('blocked' in queue && Number(queue.blocked) > 0)
                errors.push(
                    'Synchronization has blocked claims requiring recovery',
                )
            if ('stalled_claims' in queue && Number(queue.stalled_claims) > 0)
                errors.push('Synchronization has claims older than 15 minutes')
        }
        const collection =
            checks[1].status === 'fulfilled' ? checks[1].value : null
        if (
            collection &&
            typeof collection === 'object' &&
            'status' in collection &&
            collection.status === 'red'
        ) {
            errors.push('Qdrant collection status is red')
        }
        output.errors = errors
        output.ok = errors.length === 0
        return output
    }

    async maintainSnapshots(
        input: { retention?: number; intervalMs?: number } = {},
    ): Promise<Record<string, unknown>> {
        const retention = input.retention ?? 7
        const intervalMs = input.intervalMs ?? 86_400_000
        if (
            !Number.isInteger(retention) ||
            retention < 1 ||
            retention > 100 ||
            !Number.isFinite(intervalMs) ||
            intervalMs < 60_000
        ) {
            throw new Error('Invalid Qdrant snapshot retention or interval')
        }
        let snapshots = await this.deps.storage.searchQdrant.listSnapshots()
        const timestamp = (snapshot: (typeof snapshots)[number]): number => {
            if (
                !snapshot.creationTime ||
                !Number.isFinite(Date.parse(snapshot.creationTime))
            ) {
                throw new Error(
                    'Qdrant snapshot has no valid creation time; refusing unsafe retention cleanup',
                )
            }
            return Date.parse(snapshot.creationTime)
        }
        snapshots.sort((a, b) => timestamp(b) - timestamp(a))
        let created: string | null = null
        if (
            !snapshots.length ||
            Date.now() - timestamp(snapshots[0]) >= intervalMs
        ) {
            created = (await this.deps.storage.searchQdrant.createSnapshot())
                .name
            snapshots = await this.deps.storage.searchQdrant.listSnapshots()
            snapshots.sort((a, b) => timestamp(b) - timestamp(a))
        }
        const removed: string[] = []
        for (const snapshot of snapshots.slice(retention, retention + 8)) {
            await this.deps.storage.searchQdrant.deleteSnapshot(snapshot.name)
            removed.push(snapshot.name)
        }
        return {
            created,
            removed,
            retained: snapshots.length - removed.length,
            snapshotBytes: snapshots
                .filter((snapshot) => !removed.includes(snapshot.name))
                .reduce((sum, snapshot) => sum + snapshot.size, 0),
        }
    }

    async drain(
        input: {
            limit?: number
            concurrency?: number
            refill?: boolean
            shouldStop?: () => boolean
            onProgress?: (progress: {
                active: number
                claimed: number
                completed: number
                superseded: number
                failed: number
            }) => void
        } = {},
    ): Promise<{
        claimed: number
        completed: number
        superseded: number
        failed: number
        errors: Array<{ contentId: string; claimId: string; message: string }>
    }> {
        if (
            !Number.isInteger(input.limit ?? 50) ||
            (input.limit ?? 50) < 1 ||
            !Number.isInteger(input.concurrency ?? 8) ||
            (input.concurrency ?? 8) < 1
        ) {
            throw new Error(
                'Qdrant drain limit and concurrency must be positive integers',
            )
        }
        const limit = Math.max(1, Math.min(100, input.limit ?? 50))
        const concurrency = Math.max(1, Math.min(100, input.concurrency ?? 8))
        const result = {
            claimed: 0,
            completed: 0,
            superseded: 0,
            failed: 0,
            errors: [] as Array<{
                contentId: string
                claimId: string
                message: string
            }>,
        }
        const processClaim = async (claim: QdrantSyncClaim): Promise<void> => {
            try {
                let source = await this.deps.storage.searchQdrantSync.getSource(
                    claim.claim_id,
                )
                if (
                    !source ||
                    !(await this.deps.storage.searchQdrantSync.beginWrite(
                        claim.claim_id,
                    ))
                ) {
                    await this.deps.storage.searchQdrantSync.finish(
                        claim.claim_id,
                        false,
                        'Source changed before indexing',
                    )
                    result.superseded++
                    return
                }
                // Once beginWrite succeeds, claims never expire. Each content's
                // replacement and cleanup finish before its next revision runs.
                const contentId = source.contentId
                if (source.syncMode === 'payload_only') {
                    await this.deps.storage.searchQdrant.setPayloadByContentId(
                        contentId,
                        {
                            user_ids: source.userIds,
                            revision: claim.revision,
                        },
                        { maxRevision: claim.revision },
                    )
                    await this.deps.storage.searchQdrantSync.finish(
                        claim.claim_id,
                        true,
                    )
                    result.completed++
                    return
                }
                const keepPointIds: string[] = []
                while (source) {
                    await this.deps.storage.searchQdrant.syncPoints(
                        source.chunks,
                    )
                    keepPointIds.push(...source.chunks.map((chunk) => chunk.id))
                    if (!source.hasMore) break
                    source = await this.deps.storage.searchQdrantSync.getSource(
                        claim.claim_id,
                        keepPointIds.at(-1),
                    )
                }
                if (source) {
                    await this.deps.storage.searchQdrant.deleteContentPoints(
                        contentId,
                        keepPointIds,
                        claim.revision,
                    )
                }
                // A source change between pages leaves a newer revision pending.
                // Skip deletion from the incomplete snapshot and let that revision
                // replace it; no other writer can run until this claim is released.
                await this.deps.storage.searchQdrantSync.finish(
                    claim.claim_id,
                    true,
                )
                if (source) result.completed++
                else result.superseded++
            } catch (error) {
                let message =
                    error && typeof error === 'object' && 'message' in error
                        ? String(error.message)
                        : String(error)
                // Storage retains any claim that may have sent a Qdrant write.
                // Ambiguous network outcomes require explicit offline recovery.
                try {
                    await this.deps.storage.searchQdrantSync.finish(
                        claim.claim_id,
                        false,
                        message,
                    )
                } catch (finishError) {
                    message += `; unable to record claim outcome: ${String(finishError)}`
                }
                result.failed++
                result.errors.push({
                    contentId: claim.content_id,
                    claimId: claim.claim_id,
                    message,
                })
            }
        }
        if (input.refill) {
            const active = new Set<Promise<void>>()
            try {
                while (!input.shouldStop?.()) {
                    let empty = false
                    const slots = Math.min(limit, concurrency - active.size)
                    if (slots > 0) {
                        // One refill request at a time reserves only free slots.
                        // Completions during this request make room for the next
                        // refill without waiting for any slower content item.
                        const claims =
                            await this.deps.storage.searchQdrantSync.claim(
                                slots,
                            )
                        empty = claims.length === 0
                        result.claimed += claims.length
                        for (const claim of claims) {
                            const task = processClaim(claim).finally(() => {
                                active.delete(task)
                            })
                            active.add(task)
                        }
                    }
                    input.onProgress?.({
                        active: active.size,
                        claimed: result.claimed,
                        completed: result.completed,
                        superseded: result.superseded,
                        failed: result.failed,
                    })
                    if (active.size === 0) break
                    if (active.size >= concurrency || empty) {
                        await Promise.race(active)
                    }
                }
            } finally {
                // Stop claiming first; claimed writes retain their ownership
                // until every in-flight content replacement has settled.
                await Promise.allSettled(active)
            }
            return result
        }
        const claims = await this.deps.storage.searchQdrantSync.claim(limit)
        result.claimed = claims.length
        let nextClaim = 0
        await Promise.all(
            Array.from(
                { length: Math.min(concurrency, claims.length) },
                async () => {
                    while (nextClaim < claims.length)
                        await processClaim(claims[nextClaim++])
                },
            ),
        )
        return result
    }

    async runBackfill(
        input: Parameters<QdrantSearchSyncLogic['backfill']>[0],
        options: {
            shouldStop: () => boolean
            drain: () => ReturnType<QdrantSearchSyncLogic['drain']>
            onPage: (progress: QdrantBackfillProgress) => void
            onDrain: () => void
        },
    ) {
        let pages = 0
        let totalEnqueued = 0
        let totalClaimed = 0
        let totalCompleted = 0
        let totalSuperseded = 0
        let totalFailed = 0
        let progress = await this.backfill(input)
        while (true) {
            pages += 1
            totalEnqueued += progress.enqueued
            if (progress.enqueued > 0) {
                options.onPage(progress)
            }
            const drained = await options.drain()
            totalClaimed += drained.claimed
            totalCompleted += drained.completed
            totalSuperseded += drained.superseded
            totalFailed += drained.failed
            if (drained.claimed > 0) {
                options.onDrain()
            }
            if (options.shouldStop() || progress.done) {
                break
            }
            progress = await this.advanceBackfill({ limit: input.limit })
        }
        return {
            ...progress,
            pages,
            enqueued: totalEnqueued,
            claimed: totalClaimed,
            completed: totalCompleted,
            superseded: totalSuperseded,
            failed: totalFailed,
        }
    }

    async backfill(input: {
        userId?: string
        fullCorpus?: boolean
        restart?: boolean
        limit?: number
    }): Promise<QdrantBackfillProgress> {
        if (!input.userId && !input.fullCorpus) {
            throw new Error(
                'Backfill requires an account or explicit fullCorpus scope',
            )
        }
        await this.deps.storage.searchQdrantSync.configureScope(input)
        if (input.restart)
            await this.deps.storage.searchQdrantSync.requestBackfill()
        return this.advanceBackfill({ limit: input.limit })
    }

    async advanceBackfill(
        input: { limit?: number } = {},
    ): Promise<QdrantBackfillProgress> {
        return this.deps.storage.searchQdrantSync.advanceBackfill(
            Math.max(1, Math.min(input.limit ?? 500, 2000)),
        )
    }

    async status(): Promise<Record<string, unknown>> {
        return this.deps.storage.searchQdrantSync.status()
    }

    async coverage(): Promise<Record<string, unknown>> {
        return this.deps.storage.searchQdrantSync.coverage()
    }

    async recover(input: {
        claimId: string
        writersStopped: boolean
    }): Promise<boolean> {
        if (!input.writersStopped) {
            throw new Error(
                'Stop the old worker and quiesce Qdrant writes before recovering a claim',
            )
        }
        return this.deps.storage.searchQdrantSync.recover(input.claimId, true)
    }

    async rebindTarget(input: {
        expectedTarget: string
        newTarget: string
        writersStopped: boolean
    }): Promise<void> {
        if (!input.writersStopped) {
            throw new Error(
                'Stop every worker that writes to the old Qdrant target before rebinding',
            )
        }
        await this.deps.storage.searchQdrantSync.rebindTarget({
            ...input,
            writersStopped: true,
        })
    }

    async requeueSince(since: string): Promise<number> {
        const time = Date.parse(since)
        if (
            !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(since) ||
            !Number.isFinite(time)
        ) {
            throw new Error(
                'The cutoff time must be an ISO 8601 timestamp with a time zone',
            )
        }
        return this.deps.storage.searchQdrantSync.requeueSince(
            new Date(time).toISOString(),
        )
    }
}
