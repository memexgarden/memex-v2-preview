import { createPdfProbe } from '@/features/app-runtime/create-pdf-probe'
import { isMemexTutorialPage, isMemexUrl } from '@/utils/memex-url-utils'
import { isDefaultBlockedContentScriptUrl } from './content-script-url-policy'

// Runs in every frame. Only embedded frames can host the browser PDF viewer
// toolbar, so the top frame returns at once and the in-page UI stays in
// content-script.js, which runs in the top frame only.
const PDF_PROBE_CLEANUP_KEY = '__memex_pdf_probe_cleanup'

type PdfProbeGlobal = typeof globalThis & {
    [PDF_PROBE_CLEANUP_KEY]?: () => void
}

function isTopFrame(): boolean {
    try {
        return window.top === window.self
    } catch {
        return false
    }
}

function shouldRunOnUrl(url: string): boolean {
    return (
        !isDefaultBlockedContentScriptUrl(url) &&
        (!isMemexUrl(url) || isMemexTutorialPage(url))
    )
}

function startPdfProbe() {
    if (isTopFrame()) {
        return
    }

    const global = globalThis as PdfProbeGlobal
    // A re-injected probe replaces the one that is already running.
    global[PDF_PROBE_CLEANUP_KEY]?.()

    if (!shouldRunOnUrl(window.location.href)) {
        return
    }

    const probe = createPdfProbe()
    global[PDF_PROBE_CLEANUP_KEY] = () => {
        probe.dispose()
        delete global[PDF_PROBE_CLEANUP_KEY]
    }
}

startPdfProbe()
