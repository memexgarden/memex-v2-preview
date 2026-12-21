import { resolveFunctionsEndpoint } from '@app/common/features/cloud-functions/services/function-endpoint'

import type {
    UserDataMigrationWorkerBatchInput,
    UserDataMigrationWorkerBatchResult,
    UserDataMigrationWorkerServiceInterface,
} from '../types'

type FetchLike = typeof fetch

export class UserDataMigrationWorkerService implements UserDataMigrationWorkerServiceInterface {
    constructor(
        private readonly config: {
            apiUrl: string
            functionsUrl?: string
            workerToken: string
            requestTimeoutMs: number
            fetchImpl?: FetchLike
        },
    ) {}

    async runBatch(
        input: UserDataMigrationWorkerBatchInput,
        options: { signal?: AbortSignal } = {},
    ): Promise<UserDataMigrationWorkerBatchResult> {
        options.signal?.throwIfAborted()
        const timeoutController = new AbortController()
        const abortFromCaller = () =>
            timeoutController.abort(options.signal?.reason)
        options.signal?.addEventListener('abort', abortFromCaller, {
            once: true,
        })
        const timeout = setTimeout(
            () =>
                timeoutController.abort(
                    new Error('Migration worker request timed out'),
                ),
            this.config.requestTimeoutMs,
        )

        try {
            const response = await (this.config.fetchImpl ?? fetch)(
                `${resolveFunctionsEndpoint(this.config.apiUrl, this.config.functionsUrl)}/run-user-data-migration-worker`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-memex-migration-worker-token':
                            this.config.workerToken,
                    },
                    body: JSON.stringify(input),
                    signal: timeoutController.signal,
                },
            )
            const body = (await response.json().catch((error: unknown) => {
                if (response.ok) {
                    throw error
                }
                return {}
            })) as Partial<
                UserDataMigrationWorkerBatchResult & {
                    error: string
                    message: string
                }
            >
            if (!response.ok) {
                const errorMessage = [body.error, body.message]
                    .filter(
                        (value): value is string => typeof value === 'string',
                    )
                    .join(': ')
                throw new Error(
                    errorMessage
                        ? errorMessage
                        : `Migration worker returned ${response.status}`,
                )
            }

            return {
                claimed: Number(body.claimed ?? 0),
                advanced: Number(body.advanced ?? 0),
                failed: Number(body.failed ?? 0),
            }
        } finally {
            clearTimeout(timeout)
            options.signal?.removeEventListener('abort', abortFromCaller)
        }
    }
}
