import type { LoggerServiceInterface } from '@app/common/features/core/services/types'

export interface CoreServices {
    logger: LoggerServiceInterface
}

export interface EdgeRuntimeServiceInterface {
    getWaitUntil(): ((promise: Promise<unknown>) => void) | null
}
