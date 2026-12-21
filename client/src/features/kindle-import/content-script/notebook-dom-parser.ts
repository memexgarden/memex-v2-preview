import type {
    KindleImportAnnotation,
    KindleImportBook,
} from '@app/common/features/books/kindle-import'
import { normalizeKindleCoverUrl } from '@app/common/features/books/kindle-cover'

export interface KindleNotebookDomPayload {
    books: KindleImportBook[]
    annotations: KindleImportAnnotation[]
    diagnostics?: KindleNotebookDomDiagnostics
}

export interface KindleNotebookDomDiagnostics {
    bookElementCount: number
    selectedBookElementCount: number
    annotationBlockCount: number
    headerElementCount: number
    highlightElementCount: number
    noteElementCount: number
    textSample: string
}

type Root = Document | Element

const DEFAULT_MARKETPLACE_DOMAIN = 'amazon.com'
const ASIN_PATTERN = /^[A-Z0-9]{10}$/i
const NOTEBOOK_BOOK_ELEMENT_SELECTORS = [
    '.kp-notebook-library-each-book',
    '[id*="kp-notebook-book" i]',
    '[data-asin]',
    '[data-book-asin]',
    '[data-book-id]',
]

function normalizeWhitespace(value: string | null | undefined): string {
    return (value ?? '').replace(/\s+/g, ' ').trim()
}

function normalizeAnnotationWhitespace(
    value: string | null | undefined,
): string {
    return (value ?? '')
        .replace(/\r\n/g, '\n')
        .replace(/[ \t\f\v]+/g, ' ')
        .replace(/ *\n+ */g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

function stripKindleAnnotationMetadataText(value: string): string {
    return normalizeAnnotationWhitespace(value)
        .split('\n')
        .filter((line) => !looksLikeAnnotationMetadata(line))
        .join('\n')
        .replace(
            /\s+(?:note|highlight)\s*\|\s*(?:(?:page|p[aá]gina|location|local)\s*:?\s*[\d,.]+\s*(?:\|\s*)?)+$/i,
            '',
        )
        .trim()
}

function parseSrcsetCandidates(
    image: HTMLImageElement,
): Array<{ url: string; score: number }> {
    return image.srcset
        .split(',')
        .map((candidate) => candidate.trim())
        .filter(Boolean)
        .map((candidate) => {
            const [candidateUrl, descriptor] = candidate.split(/\s+/, 2)
            const widthMatch = descriptor?.match(/^(\d+)w$/i)
            const densityMatch = descriptor?.match(/^(\d+(?:\.\d+)?)x$/i)
            const score = widthMatch
                ? Number.parseInt(widthMatch[1], 10)
                : densityMatch
                  ? Number.parseFloat(densityMatch[1]) * 1000
                  : 1
            return { url: candidateUrl, score }
        })
}

function resolveImageUrl(value: string | null | undefined): string | undefined {
    if (!value) {
        return undefined
    }

    try {
        return new URL(value, document.baseURI).toString()
    } catch {
        return value
    }
}

function extractBestCoverUrl(element: Element): string | undefined {
    const image = element.querySelector<HTMLImageElement>('img')
    if (!image) {
        return undefined
    }

    const candidates = [
        ...parseSrcsetCandidates(image),
        ...(image.currentSrc ? [{ url: image.currentSrc, score: 1 }] : []),
        ...(image.src ? [{ url: image.src, score: 1 }] : []),
    ]
        .map((candidate) => ({
            ...candidate,
            url: resolveImageUrl(candidate.url),
        }))
        .filter(
            (candidate): candidate is { url: string; score: number } =>
                !!candidate.url,
        )
        .sort((a, b) => b.score - a.score)

    return normalizeKindleCoverUrl(candidates[0]?.url)
}

function stripKindleNoteLabel(value: string): string {
    return value.replace(/^note\s*:\s*/i, '').trim()
}

function annotationElementText(element: Element | null | undefined): string {
    if (!element) {
        return ''
    }

    const parts: string[] = []
    const blockTags = new Set(['ARTICLE', 'DIV', 'LI', 'P', 'SECTION'])
    const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            parts.push(node.textContent ?? '')
            return
        }
        if (!(node instanceof Element)) {
            return
        }
        if (node.tagName === 'BR') {
            parts.push('\n')
            return
        }
        const shouldSeparate = blockTags.has(node.tagName)
        if (shouldSeparate && parts.length > 0) {
            parts.push('\n')
        }
        for (const child of Array.from(node.childNodes)) {
            walk(child)
        }
        if (shouldSeparate) {
            parts.push('\n')
        }
    }

    walk(element)
    return stripKindleAnnotationMetadataText(parts.join(''))
}

function normalizeMarketplaceDomain(value?: string | null): string {
    const trimmed = (value ?? DEFAULT_MARKETPLACE_DOMAIN).trim().toLowerCase()
    try {
        return new URL(
            trimmed.includes('://') ? trimmed : `https://${trimmed}`,
        ).hostname.replace(/^www\./, '')
    } catch {
        return trimmed.replace(/^www\./, '') || DEFAULT_MARKETPLACE_DOMAIN
    }
}

function rootDocument(root: Root): Document {
    return root instanceof Document ? root : root.ownerDocument
}

function elementText(
    root: ParentNode,
    selectors: readonly string[],
): string | undefined {
    for (const selector of selectors) {
        const text = normalizeWhitespace(
            root.querySelector(selector)?.textContent,
        )
        if (text) {
            return text
        }
    }
    return undefined
}

function attributeValue(
    element: Element,
    names: readonly string[],
): string | undefined {
    for (const name of names) {
        const value = normalizeWhitespace(element.getAttribute(name))
        if (value) {
            return value
        }
    }
    return undefined
}

function findAttributeInTree(
    element: Element,
    names: readonly string[],
): string | undefined {
    const ownValue = attributeValue(element, names)
    if (ownValue) {
        return ownValue
    }

    for (const child of Array.from(element.querySelectorAll('*'))) {
        const childValue = attributeValue(child, names)
        if (childValue) {
            return childValue
        }
    }
    return undefined
}

function findKindleIdentity(element: Element): {
    asin?: string
    kindleBookId?: string
} {
    const directAsin = findAttributeInTree(element, [
        'data-asin',
        'data-book-asin',
        'asin',
    ])
    if (directAsin) {
        return { asin: directAsin }
    }

    const directBookId = findAttributeInTree(element, [
        'data-book-id',
        'data-bookid',
        'data-content-id',
    ])
    if (directBookId) {
        return ASIN_PATTERN.test(directBookId)
            ? { asin: directBookId }
            : { kindleBookId: directBookId }
    }

    const candidateText = [
        element.id,
        element.getAttribute('href'),
        element.getAttribute('data-ref'),
        ...Array.from(
            element.querySelectorAll('[data-get-annotations-for-asin]'),
        ).map((node) => node.getAttribute('data-get-annotations-for-asin')),
        ...Array.from(element.querySelectorAll('a[href]')).map((link) =>
            link.getAttribute('href'),
        ),
    ]
        .filter((value): value is string => Boolean(value))
        .join(' ')
    const asin = candidateText.match(/\b([A-Z0-9]{10})\b/i)?.[1]
    return asin ? { asin } : {}
}

function splitAuthorText(value: string | undefined): string[] | undefined {
    if (!value) {
        return undefined
    }
    const normalized = value.replace(/^by\s*:?\s*/i, '').trim()
    const authors = normalized
        .split(/\s*(?:,|;|\band\b)\s*/i)
        .map((author) => author.trim())
        .filter(Boolean)
    return authors.length > 0 ? authors : undefined
}

function extractBookFromElement(
    element: Element,
    marketplaceDomain: string,
): KindleImportBook | null {
    const searchableTexts = Array.from(
        element.querySelectorAll('.kp-notebook-searchable'),
    )
        .map((node) => normalizeWhitespace(node.textContent))
        .filter(Boolean)
    const title =
        searchableTexts[0] ??
        elementText(element, [
            '[data-testid*="title" i]',
            '[class*="title" i]',
            'h1',
            'h2',
            'h3',
            'img[alt]',
        ]) ??
        normalizeWhitespace(element.getAttribute('aria-label'))
    if (!title) {
        return null
    }

    const authorText =
        searchableTexts[1] ??
        elementText(element, [
            '[data-testid*="author" i]',
            '[class*="author" i]',
            '[id*="author" i]',
        ])
    const kindleIdentity = findKindleIdentity(element)
    const authors = splitAuthorText(authorText)
    const coverUrl = extractBestCoverUrl(element)
    const readerUrl =
        element.querySelector<HTMLAnchorElement>('a[href*="asin"], a[href]')
            ?.href ?? undefined

    return {
        title,
        marketplaceDomain,
        ...kindleIdentity,
        ...(authors ? { authors } : {}),
        ...(coverUrl ? { coverUrl } : {}),
        ...(readerUrl ? { readerUrl } : {}),
        mediaType: 'book',
        sourceLabels: ['notebook_dom'],
    }
}

function findBookElements(root: Root): Element[] {
    const elements = NOTEBOOK_BOOK_ELEMENT_SELECTORS.flatMap((selector) =>
        Array.from(root.querySelectorAll(selector)),
    )
    if (
        root instanceof Element &&
        NOTEBOOK_BOOK_ELEMENT_SELECTORS.some((selector) =>
            root.matches(selector),
        )
    ) {
        elements.unshift(root)
    }
    return [...new Set(elements)]
}

function isSelectedBookElement(element: Element): boolean {
    const className =
        typeof element.className === 'string' ? element.className : ''
    return (
        element.getAttribute('aria-selected') === 'true' ||
        /\b(selected|active|current)\b/i.test(className)
    )
}

function stableHash(value: string): string {
    let hash = 2166136261
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index)
        hash = Math.imul(hash, 16777619)
    }
    return (hash >>> 0).toString(36)
}

function parseHeader(headerText: string): {
    page?: string
    location?: string
} {
    const location =
        headerText.match(/\b(?:Location|Local)\s*:?\s*([\d,.]+)/i)?.[1] ??
        undefined
    const page =
        headerText.match(/\b(?:Page|P[aá]gina)\s*:?\s*([\d,.]+)/i)?.[1] ??
        undefined
    return {
        ...(page ? { page: page.replace(/[,.]/g, '') } : {}),
        ...(location ? { location: location.replace(/[,.]/g, '') } : {}),
    }
}

function findAnnotationBlocks(root: Root): Element[] {
    const blockSelectors = [
        '.kp-notebook-annotation',
        '[class*="kp-notebook-annotation" i]',
        'div.a-row.a-spacing-base',
        '[data-annotation-id]',
        '[data-highlight-id]',
    ]
    const blocks = blockSelectors.flatMap((selector) =>
        Array.from(root.querySelectorAll(selector)),
    )
    const elementsWithHighlightData = Array.from(
        root.querySelectorAll(
            '#annotationHighlightHeader, [id*="annotationHighlightHeader" i], #highlight, [id="highlight"], [data-annotation-id], [data-highlight-id]',
        ),
    )

    for (const element of elementsWithHighlightData) {
        const block = element.closest(
            '.kp-notebook-annotation, [class*="kp-notebook-annotation" i], div.a-row.a-spacing-base, [data-annotation-id], [data-highlight-id]',
        )
        if (block) {
            blocks.push(block)
        }
    }

    return [...new Set(blocks)]
}

function findAnnotationHeader(block: Element): Element | null {
    return block.querySelector(
        '#annotationHighlightHeader, [id*="annotationHighlightHeader" i], [class*="annotationHighlightHeader" i], [class*="highlightHeader" i]',
    )
}

function findHighlightElement(block: Element): Element | null {
    const exact = block.querySelector('#highlight, [id="highlight"]')
    if (exact) {
        return exact
    }

    const candidates = Array.from(
        block.querySelectorAll(
            '[id*="highlight" i], [class*="highlight" i], [data-testid*="highlight" i]',
        ),
    )
    return (
        candidates.find((candidate) => {
            if (candidate === findAnnotationHeader(block)) {
                return false
            }
            const text = normalizeWhitespace(candidate.textContent)
            return (
                text.length > 0 && !/\b(location|page|highlight)\b/i.test(text)
            )
        }) ?? null
    )
}

function looksLikeAnnotationMetadata(text: string): boolean {
    return /^(?:note|highlight)\s*\|\s*(?:(?:page|p[aá]gina|location|local)\s*:?\s*[\d,.]+\s*(?:\|\s*)?)+$/i.test(
        normalizeWhitespace(text),
    )
}

function extractNoteText(block: Element): string | undefined {
    const highlight = findHighlightElement(block)
    const candidates = [
        '#note',
        '[id*="note" i]',
        '[class*="note" i]',
        '[data-testid*="note" i]',
    ]

    for (const selector of candidates) {
        for (const node of Array.from(block.querySelectorAll(selector))) {
            if (node === highlight || highlight?.contains(node)) {
                continue
            }
            const text = annotationElementText(node)
            if (
                text &&
                text !== annotationElementText(highlight) &&
                !looksLikeAnnotationMetadata(text)
            ) {
                return stripKindleNoteLabel(text)
            }
        }
    }
    return undefined
}

function extractHighlightId(
    block: Element,
    highlight: Element,
): string | undefined {
    const explicitId = findAttributeInTree(block, [
        'data-annotation-id',
        'data-highlight-id',
        'data-annotationid',
        'data-id',
    ])
    if (explicitId) {
        return explicitId
    }

    const elementId = normalizeWhitespace(block.id || highlight.id)
    return elementId && elementId !== 'highlight' ? elementId : undefined
}

function getNotebookDiagnostics(
    root: Root,
    bookElements: Element[],
    annotationBlocks: Element[],
): KindleNotebookDomDiagnostics {
    const selectedBookElementCount = bookElements.filter(
        isSelectedBookElement,
    ).length
    const text = (root instanceof Document ? root.body : root).textContent ?? ''
    return {
        bookElementCount: bookElements.length,
        selectedBookElementCount,
        annotationBlockCount: annotationBlocks.length,
        headerElementCount: annotationBlocks.filter((block) =>
            Boolean(findAnnotationHeader(block)),
        ).length,
        highlightElementCount: annotationBlocks.filter((block) =>
            Boolean(findHighlightElement(block)),
        ).length,
        noteElementCount: annotationBlocks.filter((block) =>
            Boolean(extractNoteText(block)),
        ).length,
        textSample: normalizeWhitespace(text).slice(0, 500),
    }
}

export function extractKindleNotebookDomPayload(
    params: {
        root?: Root
        marketplaceDomain?: string
        selectedBook?: KindleImportBook | null
    } = {},
): KindleNotebookDomPayload {
    const root = params.root ?? document
    const documentObject = rootDocument(root)
    const marketplaceDomain = normalizeMarketplaceDomain(
        params.marketplaceDomain ??
            documentObject.location?.hostname?.replace(/^read\./, ''),
    )
    const bookElements = findBookElements(root)
    const books = bookElements
        .map((element) => extractBookFromElement(element, marketplaceDomain))
        .filter((book): book is KindleImportBook => book != null)
    const selectedBook =
        params.selectedBook ??
        bookElements
            .filter(isSelectedBookElement)
            .map((element) =>
                extractBookFromElement(element, marketplaceDomain),
            )
            .find((book): book is KindleImportBook => book != null) ??
        (books.length === 1 ? books[0] : null)

    const annotationBlocks = findAnnotationBlocks(root)
    const annotations = annotationBlocks.flatMap(
        (block): KindleImportAnnotation[] => {
            const header = findAnnotationHeader(block)
            const highlight = findHighlightElement(block)
            const text = annotationElementText(highlight)
            if (!header || !highlight || !text) {
                return []
            }

            const headerText = normalizeWhitespace(header.textContent)
            const position = parseHeader(headerText)
            const explicitHighlightId = extractHighlightId(block, highlight)
            const note = extractNoteText(block)
            const highlightId =
                explicitHighlightId ??
                `dom-${stableHash(
                    [
                        selectedBook?.asin,
                        selectedBook?.kindleBookId,
                        selectedBook?.title,
                        position.page,
                        position.location,
                        text,
                    ]
                        .filter(Boolean)
                        .join(':'),
                )}`

            return [
                {
                    marketplaceDomain,
                    ...(selectedBook?.asin
                        ? { bookAsin: selectedBook.asin }
                        : {}),
                    ...(selectedBook?.kindleBookId
                        ? { kindleBookId: selectedBook.kindleBookId }
                        : {}),
                    ...(selectedBook?.title
                        ? { bookTitle: selectedBook.title }
                        : {}),
                    highlightId,
                    text,
                    ...(note ? { note } : {}),
                    ...position,
                },
            ]
        },
    )

    return {
        books,
        annotations,
        diagnostics: getNotebookDiagnostics(
            root,
            bookElements,
            annotationBlocks,
        ),
    }
}
