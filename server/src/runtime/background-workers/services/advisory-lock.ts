export type AdvisoryLockClient = {
    connect(): Promise<unknown>
    query(
        sql: string,
        values?: unknown[],
    ): Promise<{ rows: Array<Record<string, unknown>> }>
    end(): Promise<void>
    on(event: 'error', listener: (error: Error) => void): unknown
}

export type ExclusiveRunResult<Result> =
    | { acquired: true; result: Result }
    | { acquired: false }

export interface BackgroundWorkerLockServiceInterface {
    runExclusive<Result>(params: {
        lockName: string
        onClientError: (error: Error) => void
        job: () => Promise<Result>
    }): Promise<ExclusiveRunResult<Result>>
}

/**
 * Starts a job after it acquires a Postgres session advisory lock. A replica
 * that finds the lock held skips the run. If the session ends during the job,
 * Postgres releases the lock and the job can continue.
 */
export class BackgroundWorkerLockService implements BackgroundWorkerLockServiceInterface {
    constructor(private readonly createClient: () => AdvisoryLockClient) {}

    async runExclusive<Result>(params: {
        lockName: string
        onClientError: (error: Error) => void
        job: () => Promise<Result>
    }): Promise<ExclusiveRunResult<Result>> {
        const client = this.createClient()
        client.on('error', params.onClientError)
        try {
            await client.connect()
            const { rows } = await client.query(
                'select pg_try_advisory_lock(hashtext($1)) as acquired',
                [params.lockName],
            )
            if (rows[0]?.acquired !== true) {
                return { acquired: false }
            }
            return { acquired: true, result: await params.job() }
        } finally {
            // Ending the session releases its advisory lock.
            await client
                .end()
                .catch((error: unknown) =>
                    params.onClientError(
                        error instanceof Error
                            ? error
                            : new Error(String(error)),
                    ),
                )
        }
    }
}
