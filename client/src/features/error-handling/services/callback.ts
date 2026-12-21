import type { UserDoc } from '@app/common/features/users/types'
import type { ErrorClass, ErrorHandlingServiceInterface } from './types'

export type ErrorHandlingReport =
    | {
          type: 'error'
          error: unknown
          context?: string
          errorClass: ErrorClass
          user: Pick<UserDoc, 'id' | 'email'> | null
      }
    | {
          type: 'message'
          message: string
          context?: string
          user: Pick<UserDoc, 'id' | 'email'> | null
      }

/**
 * Error handling that hands each report to a callback instead of a Sentry SDK,
 * for runtimes whose host already reports errors (for example the sidebar
 * runtime in the mobile WebView, which forwards to the app's native Sentry).
 */
export function createCallbackErrorHandlingService(
    report: (report: ErrorHandlingReport) => void,
): ErrorHandlingServiceInterface {
    let user: Pick<UserDoc, 'id' | 'email'> | null = null
    return {
        captureError: (error, { context, errorClass }) =>
            report({ type: 'error', error, context, errorClass, user }),
        captureMessage: (message, options) =>
            report({
                type: 'message',
                message,
                context: options?.context,
                user,
            }),
        setUser: (nextUser) => {
            user = nextUser ? { id: nextUser.id, email: nextUser.email } : null
        },
    }
}
