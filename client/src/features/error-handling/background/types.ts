import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type { ErrorClass } from '@/features/error-handling/services/types'

export type ErrorHandlingBackgroundEvent =
    | {
          type: 'captureError'
          error: unknown
          options: { context?: string; errorClass: ErrorClass }
      }
    | {
          type: 'captureMessage'
          message: string
          options: { context?: string }
      }

export interface ErrorHandlingBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<ErrorHandlingBackgroundEvent> {}

export interface ErrorHandlingBackgroundState {}
