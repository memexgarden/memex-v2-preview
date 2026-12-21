import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { backendLogger } from '../core/backend-logger'

export function createRunnerLogger(
    sink?: Pick<Console, 'error'> & Partial<Pick<Console, 'log' | 'warn'>>,
): LoggerServiceInterface {
    if (!sink) return backendLogger

    return {
        debug: (message, fields) => sink.log?.(message, fields),
        info: (message, fields) => sink.log?.(message, fields),
        warn: (message, fields) => sink.warn?.(message, fields),
        error: (message, fields) => sink.error(message, fields),
    }
}
