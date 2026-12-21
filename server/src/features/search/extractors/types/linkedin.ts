import type { SpeakerIdsMap } from '@app/common/features/page-interactions/types'
import type { TranscriptSegment } from '@app/common/features/youtube/types'
import { selectPreferredTranscriptSegments } from '../shared/localized'
import {
    extractScalarFields,
    joinNonEmptyParts,
    toTrimmedString,
} from '../shared/scalar'

export type LinkedInVideoTranscriptGroup = {
    language: string
    segments: TranscriptSegment[]
    videoIndex: number
    speakerIds?: SpeakerIdsMap
}

export function extractLinkedInFtsText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.author_handle),
        toTrimmedString(row.author_name),
        extractLinkedInPostText(row),
    ])
}

export function extractLinkedInPostText(row: Record<string, unknown>): string {
    return extractScalarFields(row, [
        'title',
        'headline',
        'text',
        'article_body',
        'og_description',
    ])
}

export function extractLinkedInChunkText(row: Record<string, unknown>): string {
    return extractScalarFields(row, [
        'headline',
        'text',
        'article_body',
        'og_description',
    ])
}

export function extractLinkedInEmbedText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        extractLinkedInChunkText(row),
        flattenLinkedInVideoTranscriptText(row),
    ])
}

export function extractLinkedInTranscriptGroups(
    row: Record<string, unknown>,
): LinkedInVideoTranscriptGroup[] {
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

export function flattenLinkedInVideoTranscriptText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts(
        extractLinkedInTranscriptGroups(row).flatMap((group) =>
            group.segments.map((segment) => segment.text),
        ),
    )
}
