import { splitLatexSegments } from '@/utils/latex-segments'
import type {
    SearchResultEntity,
    SearchSnippet,
} from '../search-container/logic'
import { mergeSnippetTimestampsFromChunkMatches } from '../result-cards/utils/top-level-helpers'
import { describeClampedMarkdownTextBody } from '../result-cards/utils/markdown-text-body-layout'
import { describeSnippetTextBody } from '../result-cards/utils/snippet-text-body-layout'
import {
    getPlainTextSegments,
    getPlainTextShownText,
    type PlainTextLinkOptions,
} from '../result-cards/utils/plain-text-segments'
import {
    RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    type ResultCardTextBodyLayout,
} from '../result-cards/utils/text-body-layout'

/**
 * The layout of a grid card's text body that shows match snippets when there
 * are any, else the text as `MarkdownContent`, as the DOM measurement saw it.
 * A card without text, or whose text is never clamped, cannot overflow. Null
 * when the body cannot be described; the card then measures its DOM.
 */
export const describeMarkdownCardTextBody = (params: {
    text: string | undefined
    snippets: SearchSnippet[]
    chunkMatches: SearchResultEntity['searchChunkMatches'] | undefined
    preserveLineBreaks: boolean
    flattenParagraphs: boolean
    isNeverClamped?: boolean
}): ResultCardTextBodyLayout | null => {
    const snippetParams = {
        snippets: params.snippets,
        chunkMatches: params.chunkMatches,
    }
    if (mergeSnippetTimestampsFromChunkMatches(snippetParams).length > 0) {
        return describeSnippetTextBody(snippetParams)
    }
    if (!params.text || params.isNeverClamped === true) {
        return { kind: 'never-clamped' }
    }
    return describeClampedMarkdownTextBody({
        text: params.text,
        preserveLineBreaks: params.preserveLineBreaks,
        flattenParagraphs: params.flattenParagraphs,
    })
}

/**
 * The layout of a grid card's text body that shows match snippets when there
 * are any, else the text as plain `HighlightedText` (`white-space: normal`).
 */
export const describePlainCardTextBody = (params: {
    text: string | undefined
    snippets: SearchSnippet[]
    chunkMatches: SearchResultEntity['searchChunkMatches'] | undefined
}): ResultCardTextBodyLayout | null => {
    const snippetParams = {
        snippets: params.snippets,
        chunkMatches: params.chunkMatches,
    }
    if (mergeSnippetTimestampsFromChunkMatches(snippetParams).length > 0) {
        return describeSnippetTextBody(snippetParams)
    }
    if (!params.text) {
        return { kind: 'never-clamped' }
    }
    return {
        kind: 'blocks',
        blocks: [{ text: params.text, preserveLineBreaks: false }],
        horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    }
}

/**
 * The layout of the text body of `VideoTextContent` in a grid card: text
 * match snippets when there are any, else the description in a `pre-line`
 * span. Null when a snippet has a timestamp (a `Button` row); the card then
 * measures its DOM.
 */
export const describeVideoCardTextBody = (params: {
    description: string | undefined
    snippets: SearchSnippet[]
    chunkMatches: SearchResultEntity['searchChunkMatches'] | undefined
}): ResultCardTextBodyLayout | null => {
    const displaySnippets = mergeSnippetTimestampsFromChunkMatches(params)
    if (displaySnippets.some((snippet) => typeof snippet !== 'string')) {
        return null
    }
    if (displaySnippets.length > 0) {
        return describeSnippetTextBody({
            snippets: displaySnippets,
            chunkMatches: params.chunkMatches,
        })
    }
    if (!params.description) {
        return { kind: 'never-clamped' }
    }
    return {
        kind: 'blocks',
        blocks: [{ text: params.description, preserveLineBreaks: true }],
        horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    }
}

/**
 * The layout of a grid card's text body that shows match snippets when there
 * are any, else the text as `PlainTextContent` (`white-space: pre-line`).
 * Links and @mentions are inline `<a>` elements, laid out as their labels.
 */
export const describePlainTextCardTextBody = (params: {
    text: string | undefined
    snippets: SearchSnippet[]
    chunkMatches: SearchResultEntity['searchChunkMatches'] | undefined
    linkOptions?: PlainTextLinkOptions
}): ResultCardTextBodyLayout | null => {
    const snippetParams = {
        snippets: params.snippets,
        chunkMatches: params.chunkMatches,
    }
    if (mergeSnippetTimestampsFromChunkMatches(snippetParams).length > 0) {
        return describeSnippetTextBody(snippetParams)
    }
    if (!params.text) {
        return { kind: 'never-clamped' }
    }
    const segments = getPlainTextSegments(params.text, params.linkOptions ?? {})
    return {
        kind: 'blocks',
        blocks: [
            {
                text: getPlainTextShownText(segments),
                preserveLineBreaks: true,
            },
        ],
        horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    }
}

const hasLatex = (text: string): boolean =>
    splitLatexSegments(text).some((segment) => segment.type === 'latex')

/**
 * The layout of a PDF grid card's text body: match snippets, else the
 * abstract (`white-space: normal`), both with LaTeX rendered. Null while the
 * metadata loads (a skeleton) or when the text holds a formula (a MathML box
 * of its own size); the card then measures its DOM.
 */
export const describePdfCardTextBody = (params: {
    abstract: string
    snippets: SearchSnippet[]
    chunkMatches: SearchResultEntity['searchChunkMatches'] | undefined
    isMetadataLoading: boolean
}): ResultCardTextBodyLayout | null => {
    const snippets = mergeSnippetTimestampsFromChunkMatches(params)
    if (
        snippets.some((snippet) =>
            hasLatex(typeof snippet === 'string' ? snippet : snippet.text),
        ) ||
        (snippets.length === 0 &&
            (hasLatex(params.abstract) ||
                (params.abstract.length === 0 && params.isMetadataLoading)))
    ) {
        return null
    }
    return describePlainCardTextBody({
        text: params.abstract,
        snippets: params.snippets,
        chunkMatches: params.chunkMatches,
    })
}
