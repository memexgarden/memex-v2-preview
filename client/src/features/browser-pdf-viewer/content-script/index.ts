import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { ShadowRootServiceInterface } from '../services/types'

// Stock light-theme values of `--spacing`, `--border` and `--radius`, as the
// probe read them before. Reading them at runtime pulls the whole theme CSS
// into a script that runs in every frame.
const UI_SPACING = '4px'
const UI_BORDER_COLOR = '#00000014'
const UI_RADIUS = '10px'
const PDF_VIEWER_DUMMY_BUTTON_ID = 'memex-pdf-viewer-dummy-button'
const PDF_VIEWER_DUMMY_BUTTON_LABEL = 'Memex'
const PDF_VIEWER_TOOLBAR_END_SELECTOR = '#toolbar #end'
const PROBE_OBSERVER_TIMEOUT_MS = 10_000
const PROBE_SCAN_INTERVAL_MS = 250

type SearchRoot = Document | DocumentFragment | Element

export interface BrowserPdfViewerToolbarProbe {
    dispose(): void
}

type ObservableRoot = DocumentFragment | Element

interface ProbeDiagnostics {
    enabled?: boolean
}

type ProbeLogger = ProbeDiagnostics & { logger: LoggerServiceInterface }

function logProbeDiagnostic(
    diagnostics: ProbeLogger | undefined,
    message: string,
    details?: Record<string, unknown>,
): void {
    if (!diagnostics?.enabled) {
        return
    }

    diagnostics.logger.debug('[Memex PDF probe] Toolbar detection', {
        message,
        ...details,
    })
}

function getFrameElement(win: Window): Element | null {
    try {
        return win.frameElement
    } catch {
        return null
    }
}

function getFrameElementSummary(win: Window): Record<string, unknown> | null {
    const frameElement = getFrameElement(win)
    if (!frameElement) {
        return null
    }

    return {
        tagName: frameElement.tagName,
        type: frameElement.getAttribute('type'),
        src: frameElement.getAttribute('src'),
        name: frameElement.getAttribute('name'),
        internalid: frameElement.getAttribute('internalid'),
    }
}

function getPdfViewerUrlHint(win: Window): boolean {
    const href = win.location.href.toLowerCase()
    const pathname = win.location.pathname.toLowerCase()

    return (
        href.includes('.pdf') ||
        pathname.endsWith('/pdf') ||
        href.includes('pdf-viewer')
    )
}

function getPdfFrameElementHint(win: Window): boolean {
    const frameElement = getFrameElement(win)
    if (!frameElement) {
        return false
    }

    const type = frameElement.getAttribute('type')?.toLowerCase() ?? ''
    const src = frameElement.getAttribute('src')?.toLowerCase() ?? ''
    const internalId = frameElement.getAttribute('internalid')

    return (
        type === 'application/pdf' || src.endsWith('.pdf') || internalId != null
    )
}

function getPdfViewerDomHint(
    doc: Document,
    chromeDomApi: ShadowRootServiceInterface | undefined,
): boolean {
    if (
        doc.querySelector(
            'pdf-viewer, viewer-toolbar, viewer-toolbar-dropdown, embed[type="application/pdf"], object[type="application/pdf"], iframe[type="application/pdf"], #toolbar',
        )
    ) {
        return true
    }

    return findPdfViewerToolbarEnd(doc, chromeDomApi) != null
}

function getPdfViewerFrameHints(
    doc: Document,
    win: Window,
    chromeDomApi: ShadowRootServiceInterface | undefined,
) {
    const contentType = doc.contentType.toLowerCase()
    const contentTypeHint = contentType.startsWith('application/pdf')
    const urlHint = getPdfViewerUrlHint(win)
    const frameElementHint = getPdfFrameElementHint(win)
    const domHint = getPdfViewerDomHint(doc, chromeDomApi)

    return {
        contentType,
        contentTypeHint,
        urlHint,
        frameElementHint,
        domHint,
        isLikelyPdfViewerFrame:
            contentTypeHint || urlHint || frameElementHint || domHint,
    }
}

function getAccessibleShadowRoot(
    element: Element,
    chromeDomApi?: ShadowRootServiceInterface,
    diagnostics?: ProbeLogger,
): ShadowRoot | null {
    if (element.shadowRoot) {
        logProbeDiagnostic(diagnostics, 'found open shadow root', {
            tagName: element.tagName,
            id: element.id || null,
        })
        return element.shadowRoot
    }

    try {
        if (!(element instanceof HTMLElement)) {
            return null
        }

        const shadowRoot = chromeDomApi?.openOrClosedShadowRoot?.(element)
        if (shadowRoot instanceof ShadowRoot) {
            logProbeDiagnostic(diagnostics, 'found chrome.dom shadow root', {
                tagName: element.tagName,
                id: element.id || null,
            })
        }
        return shadowRoot instanceof ShadowRoot ? shadowRoot : null
    } catch (error) {
        logProbeDiagnostic(
            diagnostics,
            'chrome.dom shadow root lookup failed',
            {
                tagName: element.tagName,
                id: element.id || null,
                error,
            },
        )
        return null
    }
}

export function findPdfViewerToolbarEnd(
    root: SearchRoot,
    chromeDomApi?: ShadowRootServiceInterface,
    diagnostics?: ProbeLogger,
): HTMLElement | null {
    const toolbarEnd = root.querySelector<HTMLElement>(
        PDF_VIEWER_TOOLBAR_END_SELECTOR,
    )
    if (toolbarEnd) {
        logProbeDiagnostic(
            diagnostics,
            'found toolbar end by direct selector',
            {
                rootType:
                    root instanceof Document
                        ? 'document'
                        : root instanceof ShadowRoot
                          ? 'shadow-root'
                          : root instanceof Element
                            ? root.tagName
                            : 'document-fragment',
            },
        )
        return toolbarEnd
    }

    const ownerDocument =
        root instanceof Document ? root : (root.ownerDocument ?? document)
    const startNode = root instanceof Document ? root.documentElement : root
    if (!startNode) {
        return null
    }

    const treeWalker = ownerDocument.createTreeWalker(startNode, 1)
    let currentNode: Node | null = treeWalker.currentNode

    while (currentNode) {
        if (currentNode instanceof Element) {
            const shadowRoot = getAccessibleShadowRoot(
                currentNode,
                chromeDomApi,
                diagnostics,
            )
            if (shadowRoot) {
                const nestedToolbarEnd = findPdfViewerToolbarEnd(
                    shadowRoot,
                    chromeDomApi,
                    diagnostics,
                )
                if (nestedToolbarEnd) {
                    return nestedToolbarEnd
                }
            }
        }

        currentNode = treeWalker.nextNode()
    }

    return null
}

export function injectBrowserPdfViewerToolbarButton({
    doc = document,
    chromeDomApi,
    diagnostics,
}: {
    doc?: Document
    chromeDomApi?: ShadowRootServiceInterface
    diagnostics: ProbeLogger
}): boolean {
    logProbeDiagnostic(diagnostics, 'attempting toolbar button injection', {
        href: doc.location?.href,
        contentType: doc.contentType,
        readyState: doc.readyState,
        hasPdfViewer: doc.querySelector('pdf-viewer') != null,
        directToolbarCount: doc.querySelectorAll('#toolbar').length,
        directEndCount: doc.querySelectorAll('#end').length,
    })

    if (doc.getElementById(PDF_VIEWER_DUMMY_BUTTON_ID)) {
        logProbeDiagnostic(
            diagnostics,
            'skipping injection because document already has button',
        )
        return false
    }

    const toolbarEnd = findPdfViewerToolbarEnd(doc, chromeDomApi, diagnostics)
    if (!toolbarEnd) {
        logProbeDiagnostic(diagnostics, 'toolbar end target not found', {
            hasPdfViewer: doc.querySelector('pdf-viewer') != null,
            hasViewerToolbar: doc.querySelector('viewer-toolbar') != null,
            directToolbarCount: doc.querySelectorAll('#toolbar').length,
            directEndCount: doc.querySelectorAll('#end').length,
        })
        return false
    }
    if (toolbarEnd.querySelector(`#${PDF_VIEWER_DUMMY_BUTTON_ID}`)) {
        logProbeDiagnostic(
            diagnostics,
            'skipping injection because toolbar already has button',
        )
        return false
    }

    const button = doc.createElement('button')
    button.id = PDF_VIEWER_DUMMY_BUTTON_ID
    button.type = 'button'
    button.textContent = PDF_VIEWER_DUMMY_BUTTON_LABEL
    button.title = 'Memex PDF toolbar probe'
    button.style.cssText = [
        'height: 28px',
        `margin: 0 ${UI_SPACING}`,
        `padding: 0 calc(${UI_SPACING} * 3)`,
        `border: 1px solid ${UI_BORDER_COLOR}`,
        `border-radius: ${UI_RADIUS}`,
        'background: transparent',
        'color: inherit',
        'font: inherit',
        'cursor: pointer',
    ].join('; ')
    button.addEventListener('click', () => {
        // oxlint-disable-next-line no-console
        console.info('[Memex] PDF viewer toolbar dummy button clicked')
    })

    try {
        toolbarEnd.appendChild(button)
        diagnostics.logger.info('Injected PDF viewer toolbar dummy button')
        logProbeDiagnostic(diagnostics, 'injected toolbar button', {
            toolbarEndTagName: toolbarEnd.tagName,
            toolbarEndId: toolbarEnd.id,
        })
        return true
    } catch (error) {
        diagnostics.logger.error(
            '[Memex PDF probe] failed to append toolbar button',
            {
                error,
            },
        )
        return false
    }
}

export function setupBrowserPdfViewerToolbarProbe(params: {
    logger: LoggerServiceInterface
    doc?: Document
    win?: Window
    chromeDomApi?: ShadowRootServiceInterface
    observerTimeoutMs?: number
    diagnostics?: ProbeDiagnostics
}): BrowserPdfViewerToolbarProbe {
    const doc = params?.doc ?? document
    const win = params?.win ?? window
    const chromeDomApi = params.chromeDomApi
    const diagnostics: ProbeLogger = {
        ...params.diagnostics,
        logger: params.logger,
    }
    const observerTimeoutMs =
        params?.observerTimeoutMs ?? PROBE_OBSERVER_TIMEOUT_MS

    const observers: MutationObserver[] = []
    const observedRoots = new Set<ObservableRoot>()
    let timeout: ReturnType<typeof setTimeout> | null = null
    let scanInterval: ReturnType<typeof setInterval> | null = null

    logProbeDiagnostic(diagnostics, 'setup started', {
        href: win.location.href,
        contentType: doc.contentType,
        readyState: doc.readyState,
        frameElement: getFrameElementSummary(win),
        hasChromeDomApi: chromeDomApi?.openOrClosedShadowRoot != null,
    })

    const dispose = () => {
        const disconnectedObservers = observers.length
        for (const observer of observers) {
            observer.disconnect()
        }
        observers.length = 0
        observedRoots.clear()
        if (timeout) {
            clearTimeout(timeout)
            timeout = null
        }
        if (scanInterval) {
            clearInterval(scanInterval)
            scanInterval = null
        }
        logProbeDiagnostic(diagnostics, 'disposed probe', {
            disconnectedObservers,
        })
    }

    const tryInject = () => {
        logProbeDiagnostic(diagnostics, 'tryInject started', {
            observedRootCount: observedRoots.size,
        })
        observeAccessibleRoots()
        if (
            injectBrowserPdfViewerToolbarButton({
                doc,
                chromeDomApi,
                diagnostics,
            })
        ) {
            dispose()
            return true
        }
        logProbeDiagnostic(
            diagnostics,
            'tryInject finished without injection',
            {
                observedRootCount: observedRoots.size,
            },
        )
        return false
    }

    const observeRoot = (root: ObservableRoot) => {
        if (observedRoots.has(root)) {
            return
        }

        const observer = new MutationObserver(() => {
            logProbeDiagnostic(diagnostics, 'mutation observer fired', {
                observedRootCount: observedRoots.size,
            })
            tryInject()
        })
        observer.observe(root, {
            childList: true,
            subtree: true,
        })
        observers.push(observer)
        observedRoots.add(root)
        logProbeDiagnostic(diagnostics, 'observing root', {
            rootType:
                root instanceof ShadowRoot
                    ? 'shadow-root'
                    : root instanceof Element
                      ? root.tagName
                      : 'document-fragment',
            observedRootCount: observedRoots.size,
        })
    }

    function observeAccessibleRoots(root: SearchRoot = doc) {
        const startNode = root instanceof Document ? root.documentElement : root
        if (!startNode) {
            return
        }

        observeRoot(startNode)

        const ownerDocument =
            root instanceof Document ? root : (root.ownerDocument ?? doc)
        const treeWalker = ownerDocument.createTreeWalker(startNode, 1)
        let currentNode: Node | null = treeWalker.currentNode

        while (currentNode) {
            if (currentNode instanceof Element) {
                const shadowRoot = getAccessibleShadowRoot(
                    currentNode,
                    chromeDomApi,
                    diagnostics,
                )
                if (shadowRoot) {
                    observeRoot(shadowRoot)
                    observeAccessibleRoots(shadowRoot)
                }
            }

            currentNode = treeWalker.nextNode()
        }
    }

    const frameHints = getPdfViewerFrameHints(doc, win, chromeDomApi)
    logProbeDiagnostic(diagnostics, 'frame hints resolved', {
        ...frameHints,
        href: win.location.href,
        frameElement: getFrameElementSummary(win),
    })

    if (!frameHints.isLikelyPdfViewerFrame) {
        logProbeDiagnostic(diagnostics, 'not a likely PDF viewer frame')
        return { dispose }
    }

    if (tryInject()) {
        return { dispose }
    }

    observeAccessibleRoots()
    logProbeDiagnostic(diagnostics, 'starting interval scan', {
        intervalMs: PROBE_SCAN_INTERVAL_MS,
        timeoutMs: observerTimeoutMs,
    })
    scanInterval = setInterval(() => {
        tryInject()
    }, PROBE_SCAN_INTERVAL_MS)

    timeout = setTimeout(() => {
        logProbeDiagnostic(diagnostics, 'probe timeout reached')
        dispose()
    }, observerTimeoutMs)

    return { dispose }
}
