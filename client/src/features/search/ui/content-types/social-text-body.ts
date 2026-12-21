import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type {
    SearchResultEntity,
    SearchSnippet,
} from '../search-container/logic'
import type { ResultCardViewMode } from '../result-cards/logic'
import {
    estimateTweetTextLineCount,
    mergeSnippetTimestampsFromChunkMatches,
} from '../result-cards/utils/top-level-helpers'
import type { ResultCardTextBodyLayout } from '../result-cards/utils/text-body-layout'
import { describeListRowMarkdownTextBody } from '../result-cards/utils/markdown-text-body-layout'
import {
    getPlainTextSegments,
    getPlainTextShownText,
} from '../result-cards/utils/plain-text-segments'
import { describeListRowLineTextBody } from './list-text-body-layouts'
import {
    describeMarkdownCardTextBody,
    describePlainTextCardTextBody,
} from './text-body-layouts'

/**
 * The text body of a social post card: a Facebook post is plain text; a
 * tweet and a Reddit post are Markdown (X articles and Reddit's own
 * Markdown), with paragraphs run together when clamped. In a list row the
 * body is the one-line clamped element itself.
 */
export const describeSocialPostTextBody = (params: {
    entityType: ContentEntity['type']
    viewMode: ResultCardViewMode | undefined
    text: string
    snippets: SearchSnippet[]
    chunkMatches: SearchResultEntity['searchChunkMatches'] | undefined
    collapsedTextLines: number
}): ResultCardTextBodyLayout | null => {
    const isTwitter = params.entityType === 'twitter'
    // `SocialContent` clamps a tweet only when it estimates more lines.
    const isClampedWhenCollapsed =
        !isTwitter ||
        estimateTweetTextLineCount(params.text) > params.collapsedTextLines
    if (params.viewMode === 'list') {
        if (params.entityType === 'facebook' || !params.text) {
            return describeListRowLineTextBody({
                ...params,
                text: getPlainTextShownText(
                    getPlainTextSegments(params.text, {}),
                ),
            })
        }
        return mergeSnippetTimestampsFromChunkMatches(params).length > 0
            ? null
            : describeListRowMarkdownTextBody({
                  text: params.text,
                  preserveLineBreaks: isTwitter,
                  flattenParagraphs: isClampedWhenCollapsed,
              })
    }
    if (params.entityType === 'facebook') {
        return describePlainTextCardTextBody(params)
    }
    return describeMarkdownCardTextBody({
        ...params,
        preserveLineBreaks: isTwitter,
        flattenParagraphs: true,
        isNeverClamped: !isClampedWhenCollapsed,
    })
}
