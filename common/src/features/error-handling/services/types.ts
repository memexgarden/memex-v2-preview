import type { UserDoc } from '../../users/types.js'

export interface ErrorHandlingServiceInterface {
    captureError(
        error: unknown,
        options: { context?: string; errorClass: ErrorClass },
    ): void
    captureMessage(message: string, options?: { context?: string }): void
    setUser(user: UserDoc | null): void
}

export type ErrorClass =
    /** Critical error that requires immediate attention. e.g., Most errors stemming from user actions. */
    | 'red'
    /** Error that requires attention but is not critical. e.g., Errors coming from non-interactive background tasks. */
    | 'yellow'
    /** All other errors. */
    | 'green'
