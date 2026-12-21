import {
    extractPrimaryYoutubeVideoEntry,
    getYoutubePrimarySummaryMap,
    getYoutubePrimaryTranscriptMap,
} from '@app/common/features/youtube/utils/media'
import type { YoutubeContentEntity } from '@app/common/features/page-interactions/types'
import { stripTranscriptSummaryReferences } from '../../utils/transcript-summary-references'
import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'
import {
    extractLocalizedSummaryText,
    extractLocalizedTranscriptText,
    selectPreferredTranscriptSegments,
} from '../shared/localized'

export function extractYoutubeThumbnailDescriptionText(
    row: Record<string, unknown>,
): string {
    const thumbnail = extractPrimaryYoutubeVideoEntry(
        row as Partial<YoutubeContentEntity>,
    )?.thumbnail
    return typeof thumbnail?.description === 'string'
        ? thumbnail.description.trim()
        : ''
}

export function extractYoutubeFtsText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.description),
        extractYoutubeSummaryText(row),
        extractLocalizedTranscriptText(getYoutubePrimaryTranscriptMap(row)),
    ])
}

export function extractYoutubeEmbedText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.description),
        extractYoutubeSummaryText(row),
        extractYoutubeThumbnailDescriptionText(row),
    ])
}

export function extractYoutubeDescriptionText(
    row: Record<string, unknown>,
): string {
    return toTrimmedString(row.description)
}

export function extractYoutubeSummaryText(
    row: Record<string, unknown>,
): string {
    return stripTranscriptSummaryReferences(
        extractLocalizedSummaryText(getYoutubePrimarySummaryMap(row)),
    )
}

export function extractYoutubePreferredTranscript(
    row: Record<string, unknown>,
) {
    return selectPreferredTranscriptSegments(
        getYoutubePrimaryTranscriptMap(row),
        'en',
    )
}
