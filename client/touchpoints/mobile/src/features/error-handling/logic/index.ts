import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import type { UserDoc } from '@app/common/features/users/types'
import type {
    SentryErrorHandlerInterface,
    SentryOperation,
} from '../services/sentry'

const MAX_QUEUED_SENTRY_OPERATIONS = 50

export class ErrorHandlingLogic implements ErrorHandlingServiceInterface {
    private isReady = false
    private queuedOperations: SentryOperation[] = []
    private latestUser: UserDoc | null = null

    constructor(
        private readonly service: SentryErrorHandlerInterface,
        scheduleAfterFirstPaint: (listener: () => void) => void,
    ) {
        scheduleAfterFirstPaint(() => this.start())
    }

    captureError: ErrorHandlingServiceInterface['captureError'] = (
        error,
        { context, errorClass },
    ) => {
        this.runOrQueue({ type: 'error', error, context, errorClass })
    }

    captureMessage: ErrorHandlingServiceInterface['captureMessage'] = (
        message,
        options,
    ) => {
        this.runOrQueue({
            type: 'message',
            message,
            context: options?.context,
        })
    }

    setUser: ErrorHandlingServiceInterface['setUser'] = (user) => {
        this.latestUser = user
    }

    private start(): void {
        if (this.isReady || !this.service.isEnabled()) {
            return
        }
        this.isReady = true
        const operations = this.queuedOperations
        this.queuedOperations = []
        for (const operation of operations) {
            this.service.sendOperation(operation, this.latestUser)
        }
    }

    private runOrQueue(operation: SentryOperation): void {
        if (!this.service.isEnabled()) {
            return
        }
        if (this.isReady) {
            this.service.sendOperation(operation, this.latestUser)
            return
        }
        this.queuedOperations.push(operation)
        if (this.queuedOperations.length > MAX_QUEUED_SENTRY_OPERATIONS) {
            this.queuedOperations.shift()
        }
    }
}
