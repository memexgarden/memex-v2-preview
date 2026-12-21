import { BrowserOffscreenDocumentService } from '@/features/offscreen-runtime/services/browser-offscreen-document-service'
import type { OffscreenDocumentServiceInterface } from '@/features/offscreen-runtime/types'

export function setupOffscreenRuntime({
    browser,
    registerLatexListener,
}: {
    browser: typeof chrome
    registerLatexListener?: (service: OffscreenDocumentServiceInterface) => void
}): OffscreenDocumentServiceInterface {
    const service = new BrowserOffscreenDocumentService(browser)
    registerLatexListener?.(service)
    return service
}
