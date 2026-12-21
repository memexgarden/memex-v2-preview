import { getEnv } from '../../../utils/env'
import type {
    BackendSentryCaptureOptions,
    BackendSentryServiceInterface,
} from '../types'

export type {
    BackendSentryCaptureOptions,
    BackendSentryServiceInterface,
} from '../types'

type BackendSentryClient = {
    captureException: (
        error: unknown,
        params: {
            captureContext: {
                tags: Record<string, string>
                extra?: Record<
                    string,
                    string | number | boolean | null | undefined
                >
                fingerprint?: string[]
            }
        },
    ) => void
    flush: (timeout: number) => PromiseLike<boolean>
}

export class BackendSentryService implements BackendSentryServiceInterface {
    private clientPromise: Promise<BackendSentryClient | null> | null = null

    constructor(
        private readonly config: {
            dsn: string
            isEnabled(): boolean
            getEnvironment(): string
        },
    ) {}

    captureException(
        error: unknown,
        options: BackendSentryCaptureOptions,
    ): void {
        void this.getClient()
            .then((client) => {
                if (client) this.captureWithClient(client, error, options)
            })
            .catch((captureError: unknown) => {
                console.warn('Backend Sentry capture failed', {
                    context: options.context,
                    error: captureError,
                })
            })
    }

    async captureExceptionAndFlush(
        error: unknown,
        options: BackendSentryCaptureOptions,
    ): Promise<boolean> {
        const client = await this.getClient()
        if (!client) {
            return false
        }

        this.captureWithClient(client, error, options)
        return client.flush(10_000)
    }

    private captureWithClient(
        client: BackendSentryClient,
        error: unknown,
        options: BackendSentryCaptureOptions,
    ): void {
        client.captureException(error, {
            captureContext: {
                tags: {
                    context: options.context,
                    ...options.tags,
                },
                extra: options.extras,
                fingerprint: options.fingerprint,
            },
        })
    }

    private async getClient(): Promise<BackendSentryClient | null> {
        // MEMEX_DISABLE_SENTRY=1 turns off error reporting for the whole
        // process, whatever the caller's isEnabled says (E2E test backends).
        if (
            getEnv('MEMEX_DISABLE_SENTRY') === '1' ||
            !this.config.isEnabled()
        ) {
            return null
        }

        // The SDK loads with the first captured error, not with every
        // function bundle that imports this service.
        if (!this.clientPromise) {
            this.clientPromise = import('@sentry/browser')
                .then(
                    ({
                        BrowserClient,
                        defaultStackParser,
                        makeFetchTransport,
                    }) =>
                        new BrowserClient({
                            dsn: this.config.dsn,
                            enabled: true,
                            environment: this.config.getEnvironment(),
                            transport: makeFetchTransport,
                            stackParser: defaultStackParser,
                            integrations: [],
                        }),
                )
                .catch((error: unknown) => {
                    this.clientPromise = null
                    throw error
                })
        }

        return this.clientPromise
    }
}
