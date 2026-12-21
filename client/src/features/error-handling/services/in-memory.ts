import type { ErrorHandlingServiceInterface } from './types'
import type { UserDoc } from '@app/common/features/users/types'

export class InMemoryErrorHandlingService implements ErrorHandlingServiceInterface {
    errors: unknown[] = []
    messages: string[] = []
    user: UserDoc | null = null

    captureError: ErrorHandlingServiceInterface['captureError'] = (
        error,
        options,
    ) => {
        this.errors.push(error)
    }

    captureMessage: ErrorHandlingServiceInterface['captureMessage'] = (
        message,
        options,
    ) => {
        this.messages.push(message)
    }

    setUser: ErrorHandlingServiceInterface['setUser'] = (user) => {
        this.user = user
    }
}
