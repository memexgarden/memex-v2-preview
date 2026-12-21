import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { BrowserClient } from '@sentry/browser'
import type { UserDoc } from '@app/common/features/users/types'
import type { ErrorHandlingServiceInterface } from './types'

async function loadClient(): Promise<BrowserClient> {
    const { createBackgroundSentryClient } = await import('./sentry-client')
    return createBackgroundSentryClient()
}

type CaptureClient = Pick<BrowserClient, 'captureException' | 'captureMessage'>

export class BackgroundSentryErrorHandler implements ErrorHandlingServiceInterface {
    private client?: CaptureClient
    private loading?: Promise<void>
    private pending: Array<(client: CaptureClient) => void> = []
    private user?: Pick<UserDoc, 'id' | 'email'>

    constructor(
        private readonly deps: { logger: LoggerServiceInterface },
        private readonly enabled = import.meta.env?.MODE === 'production' &&
            Boolean(import.meta.env?.VITE_SENTRY_DSN),
        private readonly load: () => Promise<CaptureClient> = loadClient,
    ) {}

    private capture(send: (client: CaptureClient) => void): void {
        if (!this.enabled) return
        if (this.client) {
            send(this.client)
            return
        }

        if (this.pending.length === 50) this.pending.shift()
        this.pending.push(send)
        this.loading ??= this.load()
            .then((client) => {
                this.client = client
                for (const capture of this.pending.splice(0)) capture(client)
            })
            .catch((error) => {
                this.loading = undefined
                this.deps.logger.error(
                    'Failed to initialize background Sentry',
                    { error },
                )
            })
    }

    captureError: ErrorHandlingServiceInterface['captureError'] = (
        error,
        { context, errorClass },
    ) => {
        const captureContext = {
            user: this.user,
            tags: { context, 'error-class': errorClass },
        }
        this.capture((client) =>
            client.captureException(error, { captureContext }),
        )
    }

    captureMessage: ErrorHandlingServiceInterface['captureMessage'] = (
        message,
        options,
    ) => {
        const captureContext = {
            user: this.user,
            tags: options?.context ? { context: options.context } : undefined,
        }
        this.capture((client) =>
            client.captureMessage(message, undefined, { captureContext }),
        )
    }

    setUser: ErrorHandlingServiceInterface['setUser'] = (user) => {
        this.user = user ? { id: user.id, email: user.email } : undefined
    }
}
