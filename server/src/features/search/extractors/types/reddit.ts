import { extractRedditImageAnalysisDescriptions } from '@app/common/features/reddit/utils/image-analysis'
import { extractRedditImageMediaEntries } from '@app/common/features/reddit/utils/media'
import {
    extractRedditVideoTranscriptGroups,
    flattenRedditVideoTranscriptText,
} from '@app/common/features/reddit/utils/video-transcripts'
import { selectPreferredSummaryText } from '../shared/localized'
import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'
import { packSocialTextIntoChunks } from '../shared/social-text-chunks'

export function extractRedditFtsText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.author_handle),
        toTrimmedString(row.author_name),
    ])
}

export function extractRedditEmbedText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.text),
        flattenRedditVideoTranscriptText(row.media ?? row),
        ...extractRedditImageAnalysisDescriptions(row.media ?? row),
    ])
}

export function extractRedditTextParagraphs(
    row: Record<string, unknown>,
): string[] {
    const text = toTrimmedString(row.text)
    return text.length > 0 ? packSocialTextIntoChunks(text) : []
}

export function extractRedditImageParagraphs(
    row: Record<string, unknown>,
): string[] {
    return extractRedditImageMediaEntries(row.media ?? row)
        .map((entry) => entry.description?.trim() ?? '')
        .filter((description) => description.length > 0)
}

export function extractRedditVideoSummaryTexts(
    row: Record<string, unknown>,
): Array<{ text: string; videoIndex: number }> {
    const media = Array.isArray(row.media) ? row.media : []
    return media.flatMap((entry, videoIndex) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            return []
        }
        if ((entry as { type?: unknown }).type !== 'video') {
            return []
        }

        const summary = selectPreferredSummaryText(
            (entry as { summary?: unknown }).summary,
        )

        return summary ? [{ text: summary.text, videoIndex }] : []
    })
}

export function extractRedditTranscriptGroups(row: Record<string, unknown>) {
    return extractRedditVideoTranscriptGroups(row.media ?? row)
}
