import type {
    SearchResultEntity,
    SearchSnippet,
} from '../../search-container/logic'
import {
    isTimestampSearchSnippet,
    MAX_VISIBLE_MATCH_SNIPPETS,
    mergeSnippetTimestampsFromChunkMatches,
} from './top-level-helpers'
import {
    RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    type ResultCardTextBodyLayout,
} from './text-body-layout'

// A snippet row: `py-2 px-3`, and `mb-3` below each row but the last.
const SNIPPET_HORIZONTAL_PADDING_PX = 24
const SNIPPET_VERTICAL_PADDING_PX = 16
const SNIPPET_GAP_PX = 12

/**
 * The layout of the match snippet rows that `renderMatchSnippetDescriptions`
 * shows in a clamped text body, or null when there are none or one shows a
 * timestamp badge (an inline box of its own height); the card then measures
 * its DOM.
 */
export const describeSnippetTextBody = (params: {
    snippets?: SearchSnippet[]
    chunkMatches?: SearchResultEntity['searchChunkMatches']
}): ResultCardTextBodyLayout | null => {
    const snippets = mergeSnippetTimestampsFromChunkMatches(params).slice(
        0,
        MAX_VISIBLE_MATCH_SNIPPETS,
    )
    if (
        snippets.length === 0 ||
        snippets.some((snippet) => isTimestampSearchSnippet(snippet))
    ) {
        return null
    }
    return {
        kind: 'blocks',
        blocks: snippets.map((snippet, index) => ({
            text: snippet as string,
            preserveLineBreaks: true,
            horizontalPaddingPx: SNIPPET_HORIZONTAL_PADDING_PX,
            verticalSpacePx:
                SNIPPET_VERTICAL_PADDING_PX +
                (index < snippets.length - 1 ? SNIPPET_GAP_PX : 0),
        })),
        horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
    }
}
