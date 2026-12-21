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

    getSnapshots(): BackgroundTaskSnapshot[] {
        return [...this.tasks.values()].map((task) => ({
            id: task.id,
            functionName: task.functionName,
            contextLabel: task.contextLabel,
            payload: task.payload,
            status: task.status,
            error: task.error,
        }))
    }

    async waitForIdle(options?: BackgroundTaskWaitOptions): Promise<void> {
        const timeoutMs = options?.timeoutMs ?? 5000
        const deadline = Date.now() + timeoutMs

        while (true) {
            const snapshot = [...this.tasks.values()]
            const pendingTasks = snapshot.filter(
                (task) => task.status === 'pending',
            )

            if (pendingTasks.length === 0) {
                const settledSnapshot = snapshot.map((task) => ({
                    id: task.id,
                    functionName: task.functionName,
                    contextLabel: task.contextLabel,
                    payload: task.payload,
                    status: task.status,
                    error: task.error,
                }))

                if (
                    settledSnapshot.some((task) => task.status === 'rejected')
                ) {
                    throw buildRejectedTaskError(settledSnapshot)
                }

                return
            }

            const remainingMs = deadline - Date.now()
            if (remainingMs <= 0) {
                throw new Error(
                    `Timed out waiting for background tasks to settle after ${timeoutMs}ms`,
                )
            }

            let timer: ReturnType<typeof setTimeout> | null = null
            const timeoutPromise = new Promise<never>((_, reject) => {
                timer = setTimeout(() => {
                    reject(
                        new Error(
                            `Timed out waiting for background tasks to settle after ${timeoutMs}ms`,
                        ),
                    )
                }, remainingMs)
                timer.unref?.()
            })

            try {
                await Promise.race([
                    Promise.all(
                        pendingTasks.map((task) => task.settledPromise),
                    ),
                    timeoutPromise,
                ])
            } finally {
                if (timer) {
                    clearTimeout(timer)
                }
            }
        }
    }
}
