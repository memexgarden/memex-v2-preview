import {
    KINDLE_IMPORT_NOTEBOOK_DOM_REQUEST_MESSAGE_TYPE,
    KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE,
    type KindleImportNotebookDomRequest,
    type KindleImportNotebookDomResponse,
} from '@/features/kindle-import/messages'
import type {
    KindleImportAnnotation,
    KindleImportBook,
} from '@app/common/features/books/kindle-import'
import { normalizeDateFromFreeText } from '@app/common/utils/normalize-date-from-free-text'
import {
    extractKindleNotebookDomPayload,
    type KindleNotebookDomDiagnostics,
} from './notebook-dom-parser'
import type { WebExtensionServiceInterface } from '@/features/web-extension-api/types'

const NOTEBOOK_BOOK_SELECTORS = [
    '.kp-notebook-library-each-book',
    '[id*="kp-notebook-book" i]',
    '[role="option"][data-asin]',
    '[role="option"][data-book-asin]',
    '[role="option"][data-book-id]',
    '[role="button"][data-asin]',
    '[role="button"][data-book-asin]',
    '[role="button"][data-book-id]',
]
const NOTEBOOK_CLICK_DELAY_MS = 500
const NOTEBOOK_SETTLE_TIMEOUT_MS = 5000
const NOTEBOOK_SETTLE_POLL_MS = 250
const NOTEBOOK_DELTA_OVERLAP_MS = 24 * 60 * 60 * 1000

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

function looksLoggedOut(documentObject: Document): boolean {
    const text =
        documentObject.body?.innerText ?? documentObject.body?.textContent ?? ''
    const normalized = text.toLowerCase()
    return (
        /\bsign\s*[- ]?\s*in\b/.test(normalized) &&
        (normalized.includes('amazon') || normalized.includes('kindle')) &&
        !normalized.includes('kp-notebook')
    )
}

function mergeByKey<T>(items: T[], keyFn: (item: T) => string): T[] {
    const merged = new Map<string, T>()
    for (const item of items) {
        const key = keyFn(item)
        merged.set(key, { ...merged.get(key), ...item })
    }
    return [...merged.values()]
}

function bookKey(book: KindleImportBook): string {
    return [
        book.marketplaceDomain,
        book.asin,
        book.kindleBookId,
        book.title?.trim().toLowerCase(),
    ]
        .filter(Boolean)
        .join(':')
}

function annotationKey(annotation: KindleImportAnnotation): string {
    return [
        annotation.marketplaceDomain,
        annotation.bookAsin,
        annotation.kindleBookId,
        annotation.bookTitle?.trim().toLowerCase(),
        annotation.highlightId,
        annotation.location,
        annotation.page,
        annotation.text?.slice(0, 120),
    ]
        .filter(Boolean)
        .join(':')
}

function notebookBookElements(): HTMLElement[] {
    const elements = NOTEBOOK_BOOK_SELECTORS.flatMap((selector) =>
        Array.from(document.querySelectorAll<HTMLElement>(selector)),
    )
    return [...new Set(elements)].filter((element) => {
        if (element.closest('a[href], area[href]')) {
            return false
        }
        const rect = element.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
    })
}

function extractBookAnnotatedDateText(
    element: HTMLElement,
): string | undefined {
    const dateElement = element.querySelector(
        '#kp-notebook-annotated-date, [id^="kp-notebook-annotated-date"]',
    )
    const text =
        dateElement instanceof HTMLInputElement
            ? dateElement.value
            : dateElement?.textContent
    return text?.trim() || undefined
}

function shouldStopAtBookElement(params: {
    element: HTMLElement
    since?: string | null
}): boolean {
    if (!params.since) {
        return false
    }

    const sinceMs = Date.parse(params.since)
    if (!Number.isFinite(sinceMs)) {
        return false
    }

    const annotatedDateText = extractBookAnnotatedDateText(params.element)
    const annotatedDateMs = normalizeDateFromFreeText(
        annotatedDateText ?? null,
        {
            country: 'US',
            currency: 'USD',
        },
    )
    if (annotatedDateMs == null) {
        return false
    }

    return annotatedDateMs < sinceMs - NOTEBOOK_DELTA_OVERLAP_MS
}

function clickNotebookBookElement(element: HTMLElement): void {
    const preventLinkDefault = (event: MouseEvent) => {
        const target = event.target
        if (
            target instanceof Element &&
            target.closest('a[href], area[href]')
        ) {
            event.preventDefault()
        }
    }

    document.addEventListener('click', preventLinkDefault, {
        capture: true,
        once: true,
    })
    element.dispatchEvent(
        new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            view: window,
        }),
    )
}

function visibleNotebookTextLength(): number {
    return (document.body?.innerText ?? document.body?.textContent ?? '').trim()
        .length
}

function scrollNotebookAnnotations(): void {
    const scrollTargets = [
        ...Array.from(
            document.querySelectorAll<HTMLElement>(
                '#kp-notebook-annotations, [id*="kp-notebook-annotation" i], [class*="kp-notebook-annotation" i], [id*="annotation" i], [class*="annotation" i]',
            ),
        ),
        document.scrollingElement,
        document.documentElement,
        document.body,
    ].filter(
        (element): element is HTMLElement => element instanceof HTMLElement,
    )

    for (const target of new Set(scrollTargets)) {
        target.scrollTop = target.scrollHeight
        target.dispatchEvent(new Event('scroll', { bubbles: true }))
    }

    try {
        window.scrollTo?.(0, document.documentElement.scrollHeight)
    } catch {
        // Some DOM test environments expose scrollTo without implementing it.
    }
}

async function waitForNotebookContentChange(params: {
    marketplaceDomain?: string
    previousTextLength: number
    selectedBook?: KindleImportBook
}): Promise<ReturnType<typeof extractKindleNotebookDomPayload>> {
    const startedAt = Date.now()
    let latestPayload = extractKindleNotebookDomPayload({
        marketplaceDomain: params.marketplaceDomain,
        selectedBook: params.selectedBook,
    })

    while (Date.now() - startedAt < NOTEBOOK_SETTLE_TIMEOUT_MS) {
        const currentTextLength = visibleNotebookTextLength()
        latestPayload = extractKindleNotebookDomPayload({
            marketplaceDomain: params.marketplaceDomain,
            selectedBook: params.selectedBook,
        })

        if (
            currentTextLength !== params.previousTextLength ||
            latestPayload.diagnostics?.annotationBlockCount
        ) {
            return latestPayload
        }

        await sleep(NOTEBOOK_SETTLE_POLL_MS)
    }

    return latestPayload
}

function mergeDiagnostics(
    diagnostics: Array<KindleNotebookDomDiagnostics | undefined>,
): KindleNotebookDomDiagnostics | undefined {
    const presentDiagnostics = diagnostics.filter(
        (item): item is KindleNotebookDomDiagnostics => item != null,
    )
    if (presentDiagnostics.length === 0) {
        return undefined
    }

    return presentDiagnostics.reduce<KindleNotebookDomDiagnostics>(
        (merged, item) => ({
            bookElementCount: Math.max(
                merged.bookElementCount,
                item.bookElementCount,
            ),
            selectedBookElementCount: Math.max(
                merged.selectedBookElementCount,
                item.selectedBookElementCount,
            ),
            annotationBlockCount: Math.max(
                merged.annotationBlockCount,
                item.annotationBlockCount,
            ),
            headerElementCount: Math.max(
                merged.headerElementCount,
                item.headerElementCount,
            ),
            highlightElementCount: Math.max(
                merged.highlightElementCount,
                item.highlightElementCount,
            ),
            noteElementCount: Math.max(
                merged.noteElementCount,
                item.noteElementCount,
            ),
            textSample: item.textSample || merged.textSample,
        }),
        {
            bookElementCount: 0,
            selectedBookElementCount: 0,
            annotationBlockCount: 0,
            headerElementCount: 0,
            highlightElementCount: 0,
            noteElementCount: 0,
            textSample: '',
        },
    )
}

async function extractAllNotebookDomPayload(params: {
    marketplaceDomain?: string
    since?: string | null
}): Promise<{
    books: KindleImportBook[]
    annotations: KindleImportAnnotation[]
    loggedOut?: boolean
    diagnostics?: KindleNotebookDomDiagnostics
}> {
    if (looksLoggedOut(document)) {
        return { books: [], annotations: [], loggedOut: true }
    }

    const books: KindleImportBook[] = []
    const annotations: KindleImportAnnotation[] = []
    const diagnostics: Array<KindleNotebookDomDiagnostics | undefined> = []
    const initialPayload = extractKindleNotebookDomPayload({
        marketplaceDomain: params.marketplaceDomain,
    })
    books.push(...initialPayload.books)
    annotations.push(...initialPayload.annotations)
    diagnostics.push(initialPayload.diagnostics)

    const initialBookCount = notebookBookElements().length
    for (let index = 0; index < initialBookCount; index += 1) {
        const bookElement = notebookBookElements()[index]
        if (!bookElement) {
            continue
        }
        if (
            shouldStopAtBookElement({
                element: bookElement,
                since: params.since,
            })
        ) {
            break
        }

        const clickedBook = extractKindleNotebookDomPayload({
            root: bookElement,
            marketplaceDomain: params.marketplaceDomain,
        }).books[0]
        if (clickedBook) {
            books.push(clickedBook)
        }
        const previousTextLength = visibleNotebookTextLength()
        bookElement.scrollIntoView({ block: 'center' })
        clickNotebookBookElement(bookElement)
        await sleep(NOTEBOOK_CLICK_DELAY_MS)
        const settledPayload = await waitForNotebookContentChange({
            marketplaceDomain: params.marketplaceDomain,
            previousTextLength,
            selectedBook: clickedBook,
        })
        diagnostics.push(settledPayload.diagnostics)

        scrollNotebookAnnotations()
        await sleep(NOTEBOOK_CLICK_DELAY_MS)
        const payload = extractKindleNotebookDomPayload({
            marketplaceDomain: params.marketplaceDomain,
            selectedBook: clickedBook,
        })
        books.push(...payload.books)
        annotations.push(...payload.annotations)
        diagnostics.push(payload.diagnostics)
    }

    return {
        books: mergeByKey(books, bookKey),
        annotations: mergeByKey(annotations, annotationKey),
        diagnostics: mergeDiagnostics(diagnostics),
    }
}

export function setupKindleImportNotebookDomRpc(
    webExtension: WebExtensionServiceInterface,
): () => void {
    const handleMessage = (
        message: Partial<KindleImportNotebookDomRequest>,
        _sender: unknown,
        sendResponse: (response: KindleImportNotebookDomResponse) => void,
    ) => {
        if (message?.type !== KINDLE_IMPORT_NOTEBOOK_DOM_REQUEST_MESSAGE_TYPE) {
            return false
        }

        void extractAllNotebookDomPayload({
            marketplaceDomain:
                typeof message.marketplaceDomain === 'string'
                    ? message.marketplaceDomain
                    : undefined,
            since: typeof message.since === 'string' ? message.since : null,
        })
            .then((payload) => {
                sendResponse({
                    type: KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE,
                    status: 'success',
                    payload,
                })
            })
            .catch((error) => {
                sendResponse({
                    type: KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE,
                    status: 'error',
                    message:
                        error instanceof Error
                            ? error.message
                            : 'Kindle Notebook DOM could not be extracted',
                })
            })

        return true
    }

    return webExtension.addRuntimeMessageListener(handleMessage)
}
