import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { main } from './content-script-shared'
import {
    mountHotReloadableInPageUi,
    setupHotUiReload,
} from './content-script-hot-ui'

const logger = new ConsoleLoggerService({ minLevel: 'debug' })

void main({
    mountUi: mountHotReloadableInPageUi,
    setupHotReload: setupHotUiReload,
    tolerateInitialUiMountFailure: true,
}).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    ;(
        globalThis as typeof globalThis & {
            __memex_content_script_startup_error?: string
        }
    ).__memex_content_script_startup_error = message
    logger.error('Content-script startup failed', { error })
})
