export type BackgroundTaskWaitOptions = {
    timeoutMs?: number
}

export type BackgroundTaskSnapshot = {
    id: number
    functionName: string
    contextLabel: string
    payload?: Record<string, unknown>
    status: 'pending' | 'fulfilled' | 'rejected'
    error?: unknown
}

type TrackedTask = BackgroundTaskSnapshot & {
    settledPromise: Promise<void>
}

const registeredBackgroundTaskTrackers = new Set<TestBackgroundTaskTracker>()

function formatPendingTasks(tasks: BackgroundTaskSnapshot[]): string {
    if (tasks.length === 0) {
        return 'none'
    }

    return tasks
        .map((task) => `${task.functionName}#${task.id} (${task.contextLabel})`)
        .join(', ')
}

function buildRejectedTaskError(tasks: BackgroundTaskSnapshot[]): Error {
    const rejectedTasks = tasks.filter((task) => task.status === 'rejected')
    const error = new Error(
        `Background function wait failed: ${rejectedTasks
            .map((task) => `${task.functionName}#${task.id}`)
            .join(', ')}`,
    )
    ;(error as Error & { cause?: unknown }).cause = new AggregateError(
        rejectedTasks.map((task) => task.error),
        'One or more background functions rejected',
    )
    return error
}

export function registerTestBackgroundTaskTracker(
    tracker: TestBackgroundTaskTracker,
): void {
    registeredBackgroundTaskTrackers.add(tracker)
}

export function resetRegisteredBackgroundTaskTrackers(): void {
    registeredBackgroundTaskTrackers.clear()
}

export async function assertRegisteredBackgroundTaskTrackersIdle(options?: {
    timeoutMs?: number
}): Promise<void> {
    const trackers = [...registeredBackgroundTaskTrackers]

    if (trackers.length === 0) {
        return
    }

    const results = await Promise.allSettled(
        trackers.map((tracker) => tracker.waitForIdle(options)),
    )
    const errors = results
        .filter(
            (result): result is PromiseRejectedResult =>
                result.status === 'rejected',
        )
        .map((result) => result.reason)

    if (errors.length === 1) {
        throw errors[0]
    }

    if (errors.length > 1) {
        throw new AggregateError(
            errors,
            'One or more background task trackers did not settle cleanly',
        )
    }
}

export class TestBackgroundTaskTracker {
    private nextId = 1
    private tasks = new Map<number, TrackedTask>()

    track(params: {
        functionName: string
        promise: Promise<unknown>
        contextLabel: string
        payload?: Record<string, unknown>
    }): void {
        const id = this.nextId++
        const task: TrackedTask = {
            id,
            functionName: params.functionName,
            contextLabel: params.contextLabel,
            payload: params.payload,
            status: 'pending',
            settledPromise: Promise.resolve(),
        }

        task.settledPromise = params.promise.then(
            () => {
                task.status = 'fulfilled'
            },
            (error) => {
                task.status = 'rejected'
                task.error = error
            },
        )

        this.tasks.set(id, task)
    }

    getPending(): BackgroundTaskSnapshot[] {
        return [...this.tasks.values()]
            .filter((task) => task.status === 'pending')
            .map((task) => ({
                id: task.id,
                functionName: task.functionName,
                contextLabel: task.contextLabel,
                payload: task.payload,
                status: task.status,
            }))
    }

    forgetPending(
        predicate: (task: BackgroundTaskSnapshot) => boolean,
    ): BackgroundTaskSnapshot[] {
        const forgotten: BackgroundTaskSnapshot[] = []
        for (const task of this.getPending()) {
            if (!predicate(task)) {
                continue
            }
            this.tasks.delete(task.id)
            forgotten.push(task)
        }
        return forgotten
    }

    async waitForFunction(
        functionName: string,
        options?: BackgroundTaskWaitOptions,
    ): Promise<void> {
        await this.waitForSnapshot(
            [...this.tasks.values()]
                .filter((task) => task.functionName === functionName)
                .map((task) => task.id),
            options,
        )
    }

    async waitForAllFunctions(
        functionName: string,
        options?: BackgroundTaskWaitOptions,
    ): Promise<void> {
        await this.waitForFunction(functionName, options)
    }

    async waitForIdle(options?: BackgroundTaskWaitOptions): Promise<void> {
        await this.waitForSnapshot(
            [...this.tasks.values()].map((task) => task.id),
            options,
            true,
        )
    }

    private async waitForSnapshot(
        taskIds: number[],
        options?: BackgroundTaskWaitOptions,
        includeNewTasks = false,
    ): Promise<void> {
        const timeoutMs = options?.timeoutMs ?? 5000
        const snapshot = taskIds
            .map((taskId) => this.tasks.get(taskId))
            .filter((task): task is TrackedTask => task != null)

        if (snapshot.length === 0) {
            return
        }

        let timer: ReturnType<typeof setTimeout> | null = null
        const timeoutPromise = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
                reject(
                    new Error(
                        `Timed out waiting for background functions to settle after ${timeoutMs}ms. Pending: ${formatPendingTasks(this.getPending())}`,
                    ),
                )
            }, timeoutMs)
            timer.unref?.()
        })

        let nextTaskId = this.nextId
        let pending = snapshot
        try {
            while (pending.length > 0) {
                await Promise.race([
                    Promise.all(pending.map((task) => task.settledPromise)),
                    timeoutPromise,
                ])
                if (!includeNewTasks || nextTaskId === this.nextId) {
                    break
                }
                pending = [...this.tasks.values()].filter(
                    (task) => task.id >= nextTaskId,
                )
                snapshot.push(...pending)
                nextTaskId = this.nextId
            }
        } finally {
            if (timer) {
                clearTimeout(timer)
            }
        }

        const settledSnapshot = snapshot.map((task) => ({
            id: task.id,
            functionName: task.functionName,
            contextLabel: task.contextLabel,
            payload: task.payload,
            status: task.status,
            error: task.error,
        }))

        if (settledSnapshot.some((task) => task.status === 'rejected')) {
            throw buildRejectedTaskError(settledSnapshot)
        }
    }
}
