import type {
    PdfDocumentObject,
    PdfEngine,
    Rect,
    SearchResult,
} from '@embedpdf/models'
import type { TextRegionSelector } from '@/features/annotations/types/api'
import {
    normalizePdfSearchQuery,
    PDF_PAGE_COORDINATE_SYSTEM,
} from './embedpdf-annotations'

// A text chunk (what the AI chat cites) stores its text and page range but no
// position on the page. Its text comes from the PDF's extracted text, so it
// does not always match the PDF's own text layer word for word (markdown
// markers, footnote numbers, line-break hyphens). It is found by searching
// short runs of its words from its start and from its end within its pages;
// the lines between those two matches are the passage.
const PROBE_WORDS = 5
const MAX_PROBES = 12

type TextChunkRegions = TextRegionSelector['regions']

/** The chunk's words, without markdown markers. */
function chunkWords(quote: string): string[] {
    const text = quote
        .split('\n')
        .map((line) =>
            line
                .trim()
                .replace(/^(#{1,6}|>|[-*+]|\d+\.)\s+/, '')
                .replace(/^[-*_|\s]+$/, ''),
        )
        .filter(Boolean)
        .join(' ')
    return normalizePdfSearchQuery(text).split(' ').filter(Boolean)
}

function probesFromStart(words: string[]): string[] {
    const probes: string[] = []
    for (
        let offset = 0;
        offset + PROBE_WORDS <= words.length && probes.length < MAX_PROBES;
        offset += 2
    ) {
        probes.push(words.slice(offset, offset + PROBE_WORDS).join(' '))
    }
    if (probes.length === 0 && words.length > 0) {
        probes.push(words.join(' '))
    }
    return probes
}

function probesFromEnd(words: string[]): string[] {
    const probes: string[] = []
    for (
        let end = words.length;
        end - PROBE_WORDS >= 0 && probes.length < MAX_PROBES;
        end -= 2
    ) {
        probes.push(words.slice(end - PROBE_WORDS, end).join(' '))
    }
    return probes
}

function compareResults(a: SearchResult, b: SearchResult): number {
    return a.pageIndex - b.pageIndex || a.charIndex - b.charIndex
}

function verticalBounds(rects: Rect[]): { top: number; bottom: number } {
    return {
        top: Math.min(...rects.map((rect) => rect.origin.y)),
        bottom: Math.max(
            ...rects.map((rect) => rect.origin.y + rect.size.height),
        ),
    }
}

function overlapsVertically(
    rect: Rect,
    bounds: { top: number; bottom: number },
): boolean {
    const center = rect.origin.y + rect.size.height / 2
    return center >= bounds.top && center <= bounds.bottom
}

/**
 * Finds the chunk's passage in the PDF: the highlight rects of its text, per
 * page, in page points from the top left. Null when its text is not found
 * within its pages.
 */
export async function locateTextChunkInPdf(params: {
    engine: PdfEngine
    document: PdfDocumentObject
    quote: string
    pageStart?: number
    pageEnd?: number
}): Promise<TextChunkRegions | null> {
    const words = chunkWords(params.quote)
    const lastPageIndex = params.document.pages.length - 1
    const firstPage = Math.max(0, (params.pageStart ?? 1) - 1)
    const lastPage = Math.min(
        lastPageIndex,
        (params.pageEnd ?? params.pageStart ?? lastPageIndex + 1) - 1,
    )
    const inPages = (result: SearchResult) =>
        result.pageIndex >= firstPage &&
        result.pageIndex <= lastPage &&
        result.rects.length > 0

    const search = async (probe: string) =>
        (
            await params.engine
                .searchAllPages(params.document, probe)
                .toPromise()
        ).results
            .filter(inPages)
            .sort(compareResults)

    let start: SearchResult | null = null
    for (const probe of probesFromStart(words)) {
        start = (await search(probe))[0] ?? null
        if (start) break
    }
    if (!start) {
        return null
    }

    let end: SearchResult | null = null
    for (const probe of probesFromEnd(words)) {
        end =
            (await search(probe)).find((result) =>
                words.length > PROBE_WORDS
                    ? compareResults(result, start) > 0
                    : compareResults(result, start) >= 0,
            ) ?? null
        if (end) break
    }
    end ??= start

    const startBounds = verticalBounds(start.rects)
    const endBounds = verticalBounds(end.rects)
    const regions: TextChunkRegions = []
    for (
        let pageIndex = start.pageIndex;
        pageIndex <= end.pageIndex;
        pageIndex++
    ) {
        const page = params.document.pages[pageIndex]
        if (!page) continue
        const lineRects = (
            await params.engine
                .getPageTextRects(params.document, page)
                .toPromise()
        )
            .filter((textRect) => textRect.content.trim() !== '')
            .map((textRect) => textRect.rect)
        const isStartPage = pageIndex === start.pageIndex
        const isEndPage = pageIndex === end.pageIndex
        const rects = lineRects.filter((rect) => {
            const top = rect.origin.y
            const bottom = rect.origin.y + rect.size.height
            // The first and last lines are covered by the matches' own rects,
            // which start and end where the passage does.
            if (
                isStartPage &&
                (top < startBounds.top || overlapsVertically(rect, startBounds))
            ) {
                return false
            }
            if (
                isEndPage &&
                (bottom > endBounds.bottom ||
                    overlapsVertically(rect, endBounds))
            ) {
                return false
            }
            return true
        })
        if (isStartPage) rects.unshift(...start.rects)
        if (isEndPage && end !== start) rects.push(...end.rects)
        if (rects.length > 0) {
            regions.push({ ...PDF_PAGE_COORDINATE_SYSTEM, pageIndex, rects })
        }
    }
    return regions.length > 0 ? regions : null
}
