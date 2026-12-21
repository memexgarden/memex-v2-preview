import type { TranscriptSegment } from '@app/common/features/youtube/types'
import type { SpeakerIdsMap } from '@app/common/features/page-interactions/types'
import {
    selectPreferredSummaryText,
    selectPreferredTranscriptSegments,
} from '../shared/localized'
import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'
import { packSocialTextIntoChunks } from '../shared/social-text-chunks'

export type InstagramVideoTranscriptGroup = {
    language: string
    segments: TranscriptSegment[]
    videoIndex: number
    speakerIds?: SpeakerIdsMap
}

export function extractInstagramFtsText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.author_handle),
        toTrimmedString(row.author_name),
    ])
}

export function extractInstagramEmbedText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        ...extractInstagramCaptionText(row),
        ...extractInstagramVideoSummaryTexts(row).map(({ text }) => text),
        ...extractInstagramImageParagraphs(row),
        flattenInstagramVideoTranscriptText(row),
    ])
}

export function extractInstagramCaptionText(
    row: Record<string, unknown>,
): string[] {
    const caption = toTrimmedString(row.caption)
    return caption.length > 0 ? packSocialTextIntoChunks(caption) : []
}

export function extractInstagramImageParagraphs(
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
                return [toTrimmedString(item.description)]
            }
            if (item.type === 'video') {
                return [toTrimmedString(item.thumbnail?.description)]
            }
            return []
        })
        .filter((description) => description.length > 0)
}

export function extractInstagramVideoSummaryTexts(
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

export function extractInstagramTranscriptGroups(
    row: Record<string, unknown>,
): InstagramVideoTranscriptGroup[] {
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

export function flattenInstagramVideoTranscriptText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts(
        extractInstagramTranscriptGroups(row).flatMap((group) =>
            group.segments.map((segment) => segment.text),
        ),
    )
}

export function extractInstagramProfileFtsText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.author_name),
        toTrimmedString(row.author_handle),
    ])
}

export function extractInstagramProfileEmbedText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.author_name),
        toTrimmedString(row.author_handle),
        toTrimmedString(row.description),
        ...(Array.isArray(row.bio_links)
            ? row.bio_links.map((link) => toTrimmedString(link))
            : []),
        ...extractInstagramProfileImageDescriptions(row).map(
            ({ text }) => text,
        ),
    ])
}

export function extractInstagramProfileEmbeddingTexts(
    row: Record<string, unknown>,
): { nameText: string; descriptionText: string } {
    return {
        nameText: joinNonEmptyParts([
            toTrimmedString(row.author_name),
            toTrimmedString(row.author_handle),
        ]),
        descriptionText: joinNonEmptyParts([
            toTrimmedString(row.description),
            ...(Array.isArray(row.bio_links)
                ? row.bio_links.map((link) => toTrimmedString(link))
                : []),
        ]),
    }
}

export function extractInstagramProfileImageDescriptions(
    row: Record<string, unknown>,
): Array<{ text: string; mediaIndex: number }> {
    if (!Array.isArray(row.media)) {
        return []
    }

    return row.media.flatMap((entry, mediaIndex) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            return []
        }
        const description = toTrimmedString(
            (entry as { description?: unknown }).description,
        )

        return description.length > 0 ? [{ text: description, mediaIndex }] : []
    })
}
