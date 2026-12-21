import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { setupBrowserPdfViewerToolbarProbe } from '@/features/browser-pdf-viewer/content-script'
import { ChromeShadowRootService } from '@/features/browser-pdf-viewer/services/chrome-shadow-root-service'

export function createPdfProbe() {
    const dom = globalThis.chrome?.dom
    return setupBrowserPdfViewerToolbarProbe({
        logger: new ConsoleLoggerService({ minLevel: 'debug' }),
        chromeDomApi: dom ? new ChromeShadowRootService(dom) : undefined,
    })
}
