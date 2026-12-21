import {
    extractTwitterVideoTranscriptGroups,
    flattenTwitterVideoTranscriptText,
} from '@app/common/features/twitter/utils/video-transcripts'
import { joinNonEmptyParts, toTrimmedString } from '../shared/scalar'

// Rumble media holds standard `VideoMediaEntry` objects, which the shared
// social video transcript helpers read regardless of platform.
export function extractRumbleTranscriptGroups(row: Record<string, unknown>) {
    return extractTwitterVideoTranscriptGroups(row.media)
}

export function extractRumbleFtsText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.author_name),
    ])
}

export function extractRumbleEmbedText(row: Record<string, unknown>): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.description),
        flattenTwitterVideoTranscriptText(row.media),
    ])
}

export function extractRumbleChannelFtsText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.channel_path),
    ])
}

export function extractRumbleChannelEmbedText(
    row: Record<string, unknown>,
): string {
    return joinNonEmptyParts([
        toTrimmedString(row.title),
        toTrimmedString(row.description),
    ])
}
