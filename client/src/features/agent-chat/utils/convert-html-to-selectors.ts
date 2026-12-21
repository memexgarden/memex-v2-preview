import {
    parseHtmlIntoChunks as commonParseHtmlIntoChunks,
    type HtmlChunk,
} from '@app/common/features/page-interactions/html-parsing'

export type { HtmlChunk }

/**
 * Parses HTML string and extracts meaningful chunks in order of appearance
 * Prioritizes article content and clusters lists as complete units
 */
export function parseHtmlIntoChunks(html: string): HtmlChunk[] {
    const parser = new DOMParser()
    const doc = parser.parseFromString(html, 'text/html')

    return commonParseHtmlIntoChunks(doc)
}
