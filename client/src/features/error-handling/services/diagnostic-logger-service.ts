import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import type {
    LogFields,
    LoggerServiceInterface,
} from '@app/common/features/core/services/types'
import type { ErrorHandlingServiceInterface } from './types'

/** Connects template diagnostics to Memex's existing Sentry/error-handling boundary. */
export class DiagnosticLoggerService implements LoggerServiceInterface {
    private readonly consoleLogger = new ConsoleLoggerService({
        minLevel: 'debug',
    })

    constructor(
        private readonly errorHandling: ErrorHandlingServiceInterface,
    ) {}

    debug(message: string, fields?: LogFields): void {
        this.consoleLogger.debug(message, fields)
    }

    info(message: string, fields?: LogFields): void {
        this.consoleLogger.info(message, fields)
    }

    warn(message: string, fields?: LogFields): void {
        this.consoleLogger.warn(message, fields)
        this.errorHandling.captureMessage(message)
    }

    error(message: string, fields?: LogFields): void {
        this.consoleLogger.error(message, fields)
        this.errorHandling.captureError(fields?.error ?? new Error(message), {
            context: message,
            errorClass: 'red',
        })
    }
}
