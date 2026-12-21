import type { AiRuntimeTaskKind } from '@app/common/features/ai-runtime'

export interface ExecutionCapacityLimits {
    maxConcurrentSummariesPerUser: number
    maxConcurrentExecutionsPerUser: number
    maxConcurrentExecutions: number
}

export class ExecutionCapacityError extends Error {
    readonly retryAfterSeconds = 5

    constructor() {
        super('Execution capacity is full; retry admission later')
        this.name = 'ExecutionCapacityError'
    }
}

function increment(counts: Map<string, number>, userId: string): void {
    counts.set(userId, (counts.get(userId) ?? 0) + 1)
}

function decrement(counts: Map<string, number>, userId: string): void {
    const remaining = (counts.get(userId) ?? 1) - 1
    if (remaining === 0) counts.delete(userId)
    else counts.set(userId, remaining)
}

/** Per-user and process-wide admission, before session/execution writes or native launches. */
export class ExecutionCapacity {
    private readonly summariesByUser = new Map<string, number>()
    private readonly executionsByUser = new Map<string, number>()
    private activeExecutions = 0

    constructor(
        private readonly limits: ExecutionCapacityLimits = {
            maxConcurrentSummariesPerUser: 50,
            maxConcurrentExecutionsPerUser: 150,
            maxConcurrentExecutions: 200,
        },
    ) {
        for (const limit of Object.values(limits)) {
            if (!Number.isSafeInteger(limit) || limit < 1) {
                throw new Error('Execution capacity must be a positive integer')
            }
        }
    }

    acquire(userId: string, taskKind: AiRuntimeTaskKind): () => void {
        const summary = taskKind === 'content_summary'
        if (
            this.activeExecutions >= this.limits.maxConcurrentExecutions ||
            (this.executionsByUser.get(userId) ?? 0) >=
                this.limits.maxConcurrentExecutionsPerUser ||
            (summary &&
                (this.summariesByUser.get(userId) ?? 0) >=
                    this.limits.maxConcurrentSummariesPerUser)
        ) {
            throw new ExecutionCapacityError()
        }
        this.activeExecutions += 1
        increment(this.executionsByUser, userId)
        if (summary) increment(this.summariesByUser, userId)
        let released = false
        return () => {
            if (released) return
            released = true
            this.activeExecutions -= 1
            decrement(this.executionsByUser, userId)
            if (summary) decrement(this.summariesByUser, userId)
        }
    }

    snapshot() {
        return {
            ...this.limits,
            activeExecutions: this.activeExecutions,
            activeSummaryUsers: this.summariesByUser.size,
            activeSummaries: [...this.summariesByUser.values()].reduce(
                (total, count) => total + count,
                0,
            ),
        }
    }
}
