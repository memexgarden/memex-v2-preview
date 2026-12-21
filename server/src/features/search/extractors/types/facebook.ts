import type { TranscriptSegment } from '@app/common/features/youtube/types'
import type { SpeakerIdsMap } from '@app/common/features/page-interactions/types'
import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'
import {
    selectPreferredSummaryText,
    selectPreferredTranscriptSegments,
} from '../shared/localized'
import { packSocialTextIntoChunks } from '../shared/social-text-chunks'

export type FacebookVideoTranscriptGroup = {
    language: string
    segments: TranscriptSegment[]
    videoIndex: number
    speakerIds?: SpeakerIdsMap
}

export function extractFacebookImageParagraphs(
    row: Record<string, unknown>,
): string[] {
    const media = Array.isArray(row.media) ? row.media : []
    return media
        .flatMap((entry) => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                return []
            }

            const item = entry as {
                type?: unknown
                description?: unknown
                thumbnail?: { description?: unknown }
            }

            if (item.type === 'image') {
                return typeof item.description === 'string'
                    ? [item.description.trim()]
                    : []
            }

            return []
        })
        .filter((value) => value.length > 0)
}

export function extractFacebookVideoSummaryTexts(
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

export function extractFacebookTranscriptGroups(
    row: Record<string, unknown>,
): FacebookVideoTranscriptGroup[] {
    const media = Array.isArray(row.media) ? row.media : []
    return media.flatMap((entry, videoIndex) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            return []
        }
        if ((entry as { type?: unknown }).type !== 'video') {
            return []
        }

        const transcript = selectPreferredTranscriptSegments(
            (entry as { transcript?: unknown }).transcript,
            'en',
        )
        const speakerIds = (
            entry as {
                transcript?: { speakerIds?: SpeakerIdsMap }
            }
        ).transcript?.speakerIds

        return transcript
            ? [
                  {
                      ...transcript,
                      videoIndex,
                      ...(speakerIds ? { speakerIds } : {}),
                  },
              ]
            : []
    })
}

export function extractFacebookTextParagraphs(
    row: Record<string, unknown>,
): string[] {
    const text = toTrimmedString(row.text)
    return text.length > 0 ? packSocialTextIntoChunks(text) : []
}

export function extractFacebookFtsText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.author_handle),
        toTrimmedString(row.author_name),
    ])
}

export function extractFacebookEmbedText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        ...extractFacebookTextParagraphs(row),
        ...extractFacebookVideoSummaryTexts(row).map(({ text }) => text),
        ...extractFacebookImageParagraphs(row),
    ])
}
