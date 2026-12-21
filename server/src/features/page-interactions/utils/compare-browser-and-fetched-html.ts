import {
    parseHtmlIntoChunks,
    type HtmlChunk,
} from '@app/common/features/page-interactions/html-parsing'

import { cleanHtmlForSave } from './clean-html-for-save'
import { getNodeText, isHeadingChunk } from './inspect-fetched-html-integrity'
import {
    createWordContainmentMeasure,
    tokenizeWords,
} from './measure-word-containment'

const PROSE_BASIS_MIN_WORDS = 40
const DIFF_SAMPLE_MAX_CHARACTERS = 600
const CONTAINED_CHUNK_MIN_SCORE = 0.5

export type BrowserAndFetchedHtmlComparison = {
    /** Which browser text the score measures: its prose, or all its text. */
    basis: 'prose' | 'full'
    /** Share of the browser text found in the fetched page; null without browser text. */
    score: number | null
    proseContainment: number | null
    fullContainment: number | null
    browserOnlySample: string
    originOnlySample: string
}

async function getCleanedHtmlViews(
    html: string,
): Promise<{ fullText: string; chunks: HtmlChunk[] }> {
    const cleanedHtml = await cleanHtmlForSave(html)
    if (!cleanedHtml) {
        return { fullText: '', chunks: [] }
    }
    const { parseHTML } = await import('linkedom')
    const { document } = parseHTML(cleanedHtml)
    // linkedom can return a document without a root element for some pages.
    const body = document.body ?? document.documentElement
    return {
        fullText: body ? getNodeText(body) : '',
        chunks: document.body ? parseHtmlIntoChunks(document) : [],
    }
}

function sampleUncontainedTexts(
    texts: string[],
    measureContainment: (words: string[]) => number | null,
): string {
    const parts: string[] = []
    let length = 0
    for (const text of texts) {
        if (length >= DIFF_SAMPLE_MAX_CHARACTERS) break
        const containment = measureContainment(tokenizeWords(text))
        if (containment === null || containment >= CONTAINED_CHUNK_MIN_SCORE) {
            continue
        }
        const part = text.slice(0, DIFF_SAMPLE_MAX_CHARACTERS - length)
        parts.push(part)
        length += part.length + 1
    }
    return parts.join('\n')
}

/**
 * Measures whether a fetched page has the content of the browser copy. Both
 * go through the save cleaner first, as the browser copy did in the extension.
 * The score is the share of the browser copy's prose (or of all its text,
 * when it has under 40 prose words) found in the fetched page's text.
 */
export async function compareBrowserAndFetchedHtml(params: {
    browserHtml: string
    fetchedHtml: string
}): Promise<BrowserAndFetchedHtmlComparison> {
    const [browser, origin] = await Promise.all([
        getCleanedHtmlViews(params.browserHtml),
        getCleanedHtmlViews(params.fetchedHtml),
    ])
    const browserProseTexts = browser.chunks
        .filter((chunk) => !isHeadingChunk(chunk))
        .map((chunk) => chunk.text)
    const browserProseWords = tokenizeWords(browserProseTexts.join('\n'))
    const browserFullWords = tokenizeWords(browser.fullText)
    const containedInOrigin = createWordContainmentMeasure(
        tokenizeWords(origin.fullText),
    )
    const containedInBrowser = createWordContainmentMeasure(browserFullWords)
    const proseContainment = containedInOrigin(browserProseWords)
    const fullContainment = containedInOrigin(browserFullWords)
    const basis =
        browserProseWords.length >= PROSE_BASIS_MIN_WORDS ? 'prose' : 'full'
    const browserSampleTexts =
        basis === 'prose'
            ? browserProseTexts
            : browser.chunks.length > 0
              ? browser.chunks.map((chunk) => chunk.text)
              : [browser.fullText]
    const originSampleTexts =
        origin.chunks.length > 0
            ? origin.chunks.map((chunk) => chunk.text)
            : [origin.fullText]

    return {
        basis,
        score: basis === 'prose' ? proseContainment : fullContainment,
        proseContainment,
        fullContainment,
        browserOnlySample: sampleUncontainedTexts(
            browserSampleTexts,
            containedInOrigin,
        ),
        originOnlySample: sampleUncontainedTexts(
            originSampleTexts,
            containedInBrowser,
        ),
    }
}
