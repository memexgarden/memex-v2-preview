import type { ContentEntity, MediaEntry, VideoMediaEntry } from '../types'
import { normalizeTwitterMediaEntries } from '@app/common/features/twitter/types'
import { transcriptRefHasSegments } from '@app/common/features/content-bodies/types'

function hasDescription(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0
}

function hasTranscriptSegments(
    transcript: Record<string, unknown> | undefined,
): boolean {
    if (!transcript) {
        return false
    }

    return Object.values(transcript).some(
        (segments) => Array.isArray(segments) && segments.length > 0,
    )
}

// A stored transcript (object storage reference) counts as present.
function hasVideoTranscript(entry: VideoMediaEntry): boolean {
    return (
        hasTranscriptSegments(
            entry.transcript as Record<string, unknown> | undefined,
        ) || transcriptRefHasSegments(entry.transcript_ref)
    )
}

type RequiredMediaReadinessOptions = {
    skipTranscripts?: boolean
    allowUnavailableTranscripts?: boolean
}

function hasTerminalTwitterTranscriptStatus(
    entry: MediaEntry,
    options?: RequiredMediaReadinessOptions,
): boolean {
    return (
        entry.type === 'video' &&
        (entry.transcript_status === 'empty' ||
            (options?.allowUnavailableTranscripts !== false &&
                entry.transcript_status === 'unavailable'))
    )
}

function isImageLikeMediaEntry(
    entry: MediaEntry,
): entry is Extract<MediaEntry, { type: 'image' | 'avatar' | 'banner' }> {
    return (
        entry.type === 'image' ||
        entry.type === 'avatar' ||
        entry.type === 'banner'
    )
}

function isMediaEntryRequiredReady(
    entry: MediaEntry,
    contentType?: ContentEntity['type'],
    options?: RequiredMediaReadinessOptions,
): boolean {
    if (isImageLikeMediaEntry(entry)) {
        if (
            (contentType === 'youtubeChannel' ||
                contentType === 'twitterProfile' ||
                contentType === 'linkedinProfile' ||
                contentType === 'linkedinCompany') &&
            (entry.type === 'avatar' || entry.type === 'banner')
        ) {
            return true
        }
        return hasDescription(entry.description)
    }

    if (entry.type === 'video') {
        return (
            (options?.skipTranscripts === true ||
                hasVideoTranscript(entry) ||
                (contentType === 'twitter' &&
                    hasTerminalTwitterTranscriptStatus(entry, options)) ||
                // A YouTube video without captions keeps an empty transcript
                // until the user generates one from its audio.
                ((contentType === 'youtube' ||
                    contentType === 'youtubeShorts') &&
                    entry.transcript_status === 'unavailable')) &&
            (contentType === 'youtube' ||
                contentType === 'youtubeShorts' ||
                !entry.thumbnail ||
                hasDescription(entry.thumbnail.description))
        )
    }

    return true
}

export function hasRequiredMediaEnrichment(
    entity: Partial<ContentEntity>,
    options?: RequiredMediaReadinessOptions,
): boolean {
    if (entity.type === 'image') {
        return hasDescription(entity.description)
    }

    const media =
        entity.type === 'twitter'
            ? normalizeTwitterMediaEntries(entity)
            : 'media' in entity && Array.isArray(entity.media)
              ? entity.media
              : null

    if (!media || media.length === 0) {
        return true
    }

    return media.every((entry: MediaEntry) =>
        isMediaEntryRequiredReady(entry, entity.type, options),
    )
}

export function needsRequiredMediaEnrichment(
    entity: Partial<ContentEntity>,
    options?: RequiredMediaReadinessOptions,
): boolean {
    return !hasRequiredMediaEnrichment(entity, options)
}

const SOCIAL_POST_CONTENT_TYPES = new Set<ContentEntity['type']>([
    'twitter',
    'tiktok',
    'instagram',
    'facebook',
    'linkedin',
    'reddit',
])

export function isSocialPostContentType(
    type: ContentEntity['type'] | undefined,
): boolean {
    return type != null && SOCIAL_POST_CONTENT_TYPES.has(type)
}

export function hasSocialPostVideoAwaitingTranscript(
    entity: Partial<ContentEntity>,
): boolean {
    if (!isSocialPostContentType(entity.type)) {
        return false
    }

    const media =
        entity.type === 'twitter'
            ? normalizeTwitterMediaEntries(entity)
            : 'media' in entity && Array.isArray(entity.media)
              ? entity.media
              : []

    return media.some(
        (entry: MediaEntry) =>
            entry.type === 'video' &&
            !hasVideoTranscript(entry) &&
            !(
                entity.type === 'twitter' &&
                hasTerminalTwitterTranscriptStatus(entry, {
                    allowUnavailableTranscripts: false,
                })
            ),
    )
}
