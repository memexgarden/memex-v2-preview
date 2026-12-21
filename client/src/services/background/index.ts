import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { InMemoryErrorHandlingService } from '@/features/error-handling/services/in-memory'
import { BackgroundSentryErrorHandler } from '@/features/error-handling/services/sentry'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import type { BackgroundServices, BackgroundServicesDeps } from './types'
import { setupBackgroundServicesCore } from './core'

export function setupBackgroundServices({
    errorHandling,
    ...deps
}: Omit<BackgroundServicesDeps, 'getServices'> & {
    errorHandling?: ErrorHandlingServiceInterface
}): BackgroundServices {
    return setupBackgroundServicesCore({
        ...deps,
        errorHandling:
            errorHandling ??
            // Obsidian submissions must not ship client-side telemetry.
            (import.meta.env.VITE_IS_OBSIDIAN
                ? new InMemoryErrorHandlingService()
                : new BackgroundSentryErrorHandler({
                      logger: new ConsoleLoggerService({ minLevel: 'debug' }),
                  })),
    })
}
