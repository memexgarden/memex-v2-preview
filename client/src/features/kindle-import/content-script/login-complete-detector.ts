function isKindleImportPage(location: Location): boolean {
    return (
        location.hostname.startsWith('read.amazon.') &&
        (location.pathname.includes('/notebook') ||
            location.pathname.includes('/kindle-library') ||
            location.pathname.includes('/reader'))
    )
}

function marketplaceDomainFromLocation(location: Location): string | undefined {
    if (!location.hostname.startsWith('read.')) {
        return undefined
    }
    return location.hostname.replace(/^read\./, '')
}

function isKindleLoginComplete(params: {
    documentObject: Document
    location: Location
}): boolean {
    const text =
        params.documentObject.body?.innerText ??
        params.documentObject.body?.textContent ??
        ''
    const normalized = text.toLowerCase()
    if (!normalized.trim()) {
        return false
    }
    const looksSignedOut =
        /\bsign\s*[- ]?\s*in\b/.test(normalized) &&
        (normalized.includes('amazon') || normalized.includes('kindle')) &&
        !normalized.includes('kp-notebook')

    return (
        !looksSignedOut &&
        (params.location.pathname.includes('/notebook') ||
            params.location.pathname.includes('/kindle-library') ||
            params.location.pathname.includes('/reader') ||
            normalized.includes('notebook') ||
            normalized.includes('highlight') ||
            normalized.includes('library'))
    )
}

export function setupKindleImportLoginCompleteDetector(params: {
    documentObject?: Document
    onLoginComplete: (params: { marketplaceDomain?: string }) => void
    windowObject?: Window
}): () => void {
    const targetWindow = params.windowObject ?? window
    const targetDocument = params.documentObject ?? document
    if (!isKindleImportPage(targetWindow.location)) {
        return () => undefined
    }

    let isDone = false
    let timeout: number | null = null
    let observer: MutationObserver | null = null

    const cleanup = () => {
        if (timeout) {
            targetWindow.clearTimeout(timeout)
        }
        observer?.disconnect()
        targetWindow.removeEventListener('load', checkAndDetect)
        targetDocument.removeEventListener('DOMContentLoaded', checkAndDetect)
    }

    const checkAndDetect = () => {
        if (isDone) {
            return
        }
        if (
            !isKindleLoginComplete({
                documentObject: targetDocument,
                location: targetWindow.location,
            })
        ) {
            return
        }
        isDone = true
        params.onLoginComplete({
            marketplaceDomain: marketplaceDomainFromLocation(
                targetWindow.location,
            ),
        })
        cleanup()
    }

    targetWindow.addEventListener('load', checkAndDetect)
    targetDocument.addEventListener('DOMContentLoaded', checkAndDetect)
    observer = new MutationObserver(checkAndDetect)
    if (targetDocument.body) {
        observer.observe(targetDocument.body, {
            childList: true,
            subtree: true,
        })
    }
    timeout = targetWindow.setTimeout(cleanup, 10 * 60 * 1000)
    checkAndDetect()

    return () => {
        isDone = true
        cleanup()
    }
}
