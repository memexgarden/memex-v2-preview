import type {
    SearchResultEntity,
    SearchSnippet,
} from '../search-container/logic'
import type { ResultCardViewMode } from '../result-cards/logic'
import { mergeSnippetTimestampsFromChunkMatches } from '../result-cards/utils/top-level-helpers'
import {
    RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    type ResultCardTextBodyLayout,
} from '../result-cards/utils/text-body-layout'
import {
    describePdfCardTextBody,
    describePlainCardTextBody,
    describePlainTextCardTextBody,
    describeVideoCardTextBody,
} from './text-body-layouts'
import type { PlainTextLinkOptions } from '../result-cards/utils/plain-text-segments'

// In a list row, each content type's rules show its text body (the element
// with `data-testid="shrinkable-text-body"`) in one clamped line with
// `white-space: normal` and `overflow-wrap: normal`, also while the card
// measures. The match snippet rows are blocks in that clamped box; the
// layouts below leave them to the DOM measurement.

type SnippetParams = {
    snippets: SearchSnippet[]
    chunkMatches: SearchResultEntity['searchChunkMatches'] | undefined
}

const hasSnippets = (params: SnippetParams): boolean =>
    mergeSnippetTimestampsFromChunkMatches(params).length > 0

/**
 * A list row's text body that holds its text as inline content: it overflows
 * when the text takes more than one line.
 */
export const describeListRowLineTextBody = (
    params: SnippetParams & { text: string | undefined },
): ResultCardTextBodyLayout | null => {
    if (hasSnippets(params)) {
        return null
    }
    if (!params.text) {
        return { kind: 'never-clamped' }
    }
    return {
        kind: 'blocks',
        blocks: [
            {
                text: params.text,
                preserveLineBreaks: false,
                hasNormalOverflowWrap: true,
            },
        ],
        horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
        collapsedLineCount: 1,
    }
}

/**
 * A list row's text body whose text sits in a `line-clamp-1` element of its
 * own (profiles, videos, PDF abstracts): that element clips its overflow, so
 * the text body never overflows.
 */
export const describeListRowClippedTextBody = (
    params: SnippetParams,
): ResultCardTextBodyLayout | null =>
    hasSnippets(params) ? null : { kind: 'never-clamped' }

/** Web pages and publications: plain text, one clamped line in a list row. */
export const describePlainTextBodyForView = (
    params: SnippetParams & {
        viewMode: ResultCardViewMode | undefined
        text: string | undefined
    },
): ResultCardTextBodyLayout | null =>
    params.viewMode === 'list'
        ? describeListRowLineTextBody(params)
        : describePlainCardTextBody(params)

/** Profile cards: the description, clipped to one line in a list row. */
export const describeProfileTextBodyForView = (
    params: SnippetParams & {
        viewMode: ResultCardViewMode | undefined
        text: string | undefined
        linkOptions?: PlainTextLinkOptions
    },
): ResultCardTextBodyLayout | null =>
    params.viewMode === 'list'
        ? describeListRowClippedTextBody(params)
        : describePlainTextCardTextBody(params)

/** `VideoTextContent`: the description, clipped to one line in a list row. */
export const describeVideoTextBodyForView = (
    params: SnippetParams & {
        viewMode: ResultCardViewMode | undefined
        description: string | undefined
    },
): ResultCardTextBodyLayout | null =>
    params.viewMode === 'list'
        ? describeListRowClippedTextBody(params)
        : describeVideoCardTextBody(params)

/**
 * PDFs: in a list row the abstract sits in a `line-clamp-1` element of its
 * own; the metadata skeleton and the snippet rows are left to the DOM
 * measurement.
 */
export const describePdfTextBodyForView = (
    params: SnippetParams & {
        viewMode: ResultCardViewMode | undefined
        abstract: string
        isMetadataLoading: boolean
    },
): ResultCardTextBodyLayout | null => {
    if (params.viewMode !== 'list') {
        return describePdfCardTextBody(params)
    }
    return params.abstract.length === 0 && params.isMetadataLoading
        ? null
        : describeListRowClippedTextBody(params)
}

/**
 * Instagram posts: in the grid a carousel card renders no text body. In a
 * list row the caption is not the one-line clamped element, so it clamps as
 * in the grid, at the row's width; a carousel row lays its media out in
 * nested slots and is left to the DOM measurement.
 */
export const describeInstagramPostTextBodyForView = (
    params: SnippetParams & {
        viewMode: ResultCardViewMode | undefined
        hasCarousel: boolean
        text: string | undefined
    },
): ResultCardTextBodyLayout | null => {
    if (params.viewMode !== 'list') {
        return params.hasCarousel
            ? { kind: 'never-clamped' }
            : describePlainTextCardTextBody(params)
    }
    return params.hasCarousel || hasSnippets(params)
        ? null
        : describePlainTextCardTextBody(params)
}

/**
 * LinkedIn posts: in a list row the post text sits in a block with
 * `overflow: hidden` inside the one-line clamped element, so whether the
 * clamp counts its lines is the browser's call; the row is left to the DOM
 * measurement.
 */
export const describeLinkedInPostTextBodyForView = (
    params: SnippetParams & {
        viewMode: ResultCardViewMode | undefined
        text: string | undefined
    },
): ResultCardTextBodyLayout | null =>
    params.viewMode === 'list' ? null : describePlainTextCardTextBody(params)
