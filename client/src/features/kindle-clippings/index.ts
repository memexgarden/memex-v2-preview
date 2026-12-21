import type {
    KindleClippingBookCandidate,
    KindleClippingBookMetadata,
    KindleClippingEntry,
    KindleClippingsBookExport,
    KindleClippingsParseResult,
} from '@app/common/features/kindle-clippings/types'

interface NormalizedClipping {
    title: string
    author?: string
    type: string
    locationStart?: number
    locationEnd?: number
    pageStart?: number
    pageEnd?: number
    addedOn?: string
    content?: string
    rawMetadata: string
    sourceIndex: number
}

interface ParsedClippings {
    rawBlockCount: number
    parsedBlockCount: number
    normalized: NormalizedClipping[]
}

const KINDLE_CLIPPING_SEPARATOR = /^==========[ \t]*$/m
const KINDLE_TITLE_PATTERN = /^(.+?)(?:\s*\((.+)\))?\s*$/
const KINDLE_METADATA_PATTERN = /^-\s+Your\s+(.+?)\s+at\s+(.+)$/
const KINDLE_LOCATION_PATTERN = /location\s+(\d+(?:-\d+)?)/i
const KINDLE_PAGE_PATTERN = /page\s+(\d+(?:-\d+)?)/i
const KINDLE_ADDED_ON_PATTERN = /Added on\s+(.+)$/i

const MONTH_NUMBERS: Record<string, string> = {
    January: '01',
    February: '02',
    March: '03',
    April: '04',
    May: '05',
    June: '06',
    July: '07',
    August: '08',
    September: '09',
    October: '10',
    November: '11',
    December: '12',
}

function normalizeKeyPart(value: string | undefined): string {
    return (value ?? '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
}

function parseNumberRange(value: string | undefined): {
    start?: number
    end?: number
} {
    if (!value) return {}
    const [startRaw, endRaw = startRaw] = value.split('-', 2)
    const start = Number(startRaw)
    const end = Number(endRaw)

    return {
        ...(Number.isFinite(start) ? { start } : {}),
        ...(Number.isFinite(end) ? { end } : {}),
    }
}

function parseKindleAddedOn(value: string | undefined): string | undefined {
    const match = value?.match(
        /^[A-Za-z]+,\s+(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/,
    )
    if (!match) return undefined

    const [, day, monthName, year, hour, minute, second] = match
    const month = MONTH_NUMBERS[monthName]
    if (!month) return undefined

    return `${year}-${month}-${day.padStart(2, '0')} ${hour}:${minute}:${second}`
}

function parseKindleTitle(line: string): { title: string; author?: string } {
    const clean = line.replace(/^\ufeff/, '').trim()
    const match = clean.match(KINDLE_TITLE_PATTERN)
    if (!match) return { title: clean }

    return {
        title: match[1].trim(),
        ...(match[2]?.trim() ? { author: match[2].trim() } : {}),
    }
}

function parseLocalKindleClippings(text: string): ParsedClippings {
    const rawBlocks = text
        .replace(/^\ufeff/, '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .split(KINDLE_CLIPPING_SEPARATOR)
        .map((block) => block.split('\n'))
        .filter((lines) => lines.some((line) => line.trim()))

    const normalized = rawBlocks.flatMap((rawLines, sourceIndex) => {
        let lines = rawLines
        while (lines[0]?.trim() === '') lines = lines.slice(1)
        while (lines.at(-1)?.trim() === '') lines = lines.slice(0, -1)
        if (lines.length < 2) return []

        const title = parseKindleTitle(lines[0])
        const rawMetadata = lines[1].trim()
        const metadataMatch = rawMetadata.match(KINDLE_METADATA_PATTERN)
        if (!metadataMatch) return []

        const [, type, metadataDetails] = metadataMatch
        const location = parseNumberRange(
            metadataDetails.match(KINDLE_LOCATION_PATTERN)?.[1],
        )
        const page = parseNumberRange(
            metadataDetails.match(KINDLE_PAGE_PATTERN)?.[1],
        )
        const addedOn = parseKindleAddedOn(
            metadataDetails.match(KINDLE_ADDED_ON_PATTERN)?.[1]?.trim(),
        )
        const content = lines.slice(2).join('\n').trim()

        return [
            {
                ...title,
                type: type.trim(),
                ...(location.start != null
                    ? { locationStart: location.start }
                    : {}),
                ...(location.end != null ? { locationEnd: location.end } : {}),
                ...(page.start != null ? { pageStart: page.start } : {}),
                ...(page.end != null ? { pageEnd: page.end } : {}),
                ...(addedOn ? { addedOn } : {}),
                ...(content ? { content } : {}),
                rawMetadata,
                sourceIndex,
            },
        ]
    })

    return {
        rawBlockCount: rawBlocks.length,
        parsedBlockCount: normalized.length,
        normalized,
    }
}

export function buildKindleClippingBookKey(input: {
    title: string
    author?: string
    authors?: string[]
}): string {
    const authorText =
        input.author ?? input.authors?.filter(Boolean).join(', ') ?? ''
    return `${normalizeKeyPart(input.title)}::${normalizeKeyPart(authorText)}`
}

function normalizeAuthorList(author: string | undefined): string[] | undefined {
    const trimmed = author?.trim()
    return trimmed ? [trimmed] : undefined
}

function mapNormalizedClipping(clip: NormalizedClipping): KindleClippingEntry {
    const authors = normalizeAuthorList(clip.author)
    const bookKey = buildKindleClippingBookKey({
        title: clip.title,
        author: clip.author,
    })

    return {
        id: `${bookKey}:${clip.sourceIndex}`,
        bookKey,
        title: clip.title,
        ...(clip.author ? { author: clip.author } : {}),
        ...(authors ? { authors } : {}),
        type: clip.type,
        ...(clip.locationStart != null
            ? { locationStart: clip.locationStart }
            : {}),
        ...(clip.locationEnd != null ? { locationEnd: clip.locationEnd } : {}),
        ...(clip.pageStart != null ? { pageStart: clip.pageStart } : {}),
        ...(clip.pageEnd != null ? { pageEnd: clip.pageEnd } : {}),
        ...(clip.addedOn ? { addedOn: clip.addedOn } : {}),
        ...(clip.content ? { content: clip.content } : {}),
        rawMetadata: clip.rawMetadata,
        sourceIndex: clip.sourceIndex,
    }
}

function normalizeParserInput(text: string): string {
    return text.replace(
        /^-\s+Your\s+(.+?)\s+on\s+(page\s+\d+(?:-\d+)?(?:\s*\|.*)?)$/gim,
        '- Your $1 at $2',
    )
}

export function parseKindleClippingsText(
    text: string,
): KindleClippingsParseResult {
    const parsed = parseLocalKindleClippings(normalizeParserInput(text))
    const highlights = parsed.normalized.map(mapNormalizedClipping)
    const booksByKey = new Map<string, KindleClippingBookCandidate>()

    for (const highlight of highlights) {
        if (!booksByKey.has(highlight.bookKey)) {
            booksByKey.set(highlight.bookKey, {
                clientBookKey: highlight.bookKey,
                title: highlight.title,
                ...(highlight.authors ? { authors: highlight.authors } : {}),
            })
        }
    }

    return {
        books: [...booksByKey.values()],
        highlights,
        rawBlockCount: parsed.rawBlockCount,
        parsedBlockCount: parsed.parsedBlockCount,
    }
}

function metadataByBookKey(
    metadata: KindleClippingBookMetadata[],
): Map<string, KindleClippingBookMetadata> {
    return new Map(metadata.map((book) => [book.clientBookKey, book]))
}

export function buildKindleClippingsBookExport(input: {
    parsed: KindleClippingsParseResult
    books?: KindleClippingBookMetadata[]
}): KindleClippingsBookExport[] {
    const enrichedByKey = metadataByBookKey(input.books ?? [])
    const highlightsByBookKey = new Map<string, KindleClippingEntry[]>()

    for (const highlight of input.parsed.highlights) {
        const highlights = highlightsByBookKey.get(highlight.bookKey) ?? []
        highlights.push(highlight)
        highlightsByBookKey.set(highlight.bookKey, highlights)
    }

    return input.parsed.books.map((book) => ({
        ...book,
        ...(enrichedByKey.get(book.clientBookKey) ?? {}),
        highlights: highlightsByBookKey.get(book.clientBookKey) ?? [],
    }))
}

function csvValue(value: unknown): string {
    if (value == null) {
        return ''
    }
    const text = Array.isArray(value) ? value.join('; ') : String(value)
    const startsLikeFormula =
        /^\s*[=+@＝＋－＠-]/.test(text) || /^[\t\r\n]/.test(text)
    const escapedText =
        typeof value !== 'number' && startsLikeFormula ? `'${text}` : text
    return /[",;\n\r]/.test(escapedText)
        ? `"${escapedText.replace(/"/g, '""')}"`
        : escapedText
}

const CSV_HEADERS = [
    'book_title',
    'book_authors',
    'book_cover_url',
    'book_isbn_13',
    'book_publisher',
    'book_published_date',
    'book_page_count',
    'book_language',
    'book_google_books_volume_id',
    'highlight_type',
    'highlight_location_start',
    'highlight_location_end',
    'highlight_page_start',
    'highlight_page_end',
    'highlight_added_on',
    'highlight_content',
    'raw_metadata',
] as const

export function exportKindleClippingsToJson(
    books: KindleClippingsBookExport[],
): string {
    return `${JSON.stringify(books, null, 2)}\n`
}

export function exportKindleClippingsToCsv(
    books: KindleClippingsBookExport[],
): string {
    const rows = [CSV_HEADERS.join(',')]

    for (const book of books) {
        for (const highlight of book.highlights) {
            rows.push(
                [
                    book.title,
                    book.authors,
                    book.cover_url,
                    book.isbn_13,
                    book.publisher,
                    book.published_date,
                    book.page_count,
                    book.language,
                    book.google_books?.volume_id,
                    highlight.type,
                    highlight.locationStart,
                    highlight.locationEnd,
                    highlight.pageStart,
                    highlight.pageEnd,
                    highlight.addedOn,
                    highlight.content,
                    highlight.rawMetadata,
                ]
                    .map(csvValue)
                    .join(','),
            )
        }
    }

    return `${rows.join('\n')}\n`
}
