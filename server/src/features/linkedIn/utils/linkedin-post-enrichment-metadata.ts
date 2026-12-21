import type {
    LinkedInContentEntity,
    LinkedInProfileContentEntity,
    SocialPostMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import { isTranscriptBodyRef } from '@app/common/features/content-bodies/utils'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { RecoverableEnrichContentOutput } from '../../../functions/utils/deferred-enrichment'

export function toLinkedInMetadata(
    metadata: unknown,
): Partial<LinkedInContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<LinkedInContentEntity>
}

export function buildLinkedInContentOutput(params: {
    rowId: string
    metadata: Partial<LinkedInContentEntity>
    updated: boolean
    message?: string
    includeEntity?: boolean
    recoverableError?: RecoverableEnrichContentOutput['recoverableError']
}): RecoverableEnrichContentOutput {
    return {
        success: true,
        updated: params.updated,
        message: params.message,
        ...(params.recoverableError
            ? { recoverableError: params.recoverableError }
            : {}),
        ...(params.includeEntity
            ? {
                  entity: {
                      ...params.metadata,
                      id: params.rowId,
                      type: 'linkedin',
                  } as LinkedInContentEntity,
              }
            : {}),
    }
}

export function stripStoragePath(
    entry: SocialPostMediaEntry,
): SocialPostMediaEntry {
    if (entry.type !== 'image') {
        return entry
    }

    const { storage_path: _storagePath, ...rest } = entry
    return rest
}

function getPreferredString(
    ...values: Array<string | undefined | null>
): string | undefined {
    for (const value of values) {
        const trimmed = value?.trim()
        if (trimmed) {
            return trimmed
        }
    }
    return undefined
}

function normalizeTranscriptLanguage(language?: string): string {
    const normalized = language?.trim().toLowerCase().replace(/_/g, '-') ?? ''
    const baseLanguage = normalized.split('-')[0]
    return baseLanguage && /^[a-z]{2,3}$/.test(baseLanguage)
        ? baseLanguage
        : 'en'
}

export function mapTranscriptSegments(
    transcription: MediaTranscriptionResponse,
): NonNullable<VideoMediaEntry['transcript']> | null {
    const language = normalizeTranscriptLanguage(
        transcription.transcription_info?.language,
    )
    const segments = (transcription.segments ?? [])
        .map((segment): TranscriptSegment | null => {
            const text = segment.text?.trim()
            if (!text) {
                return null
            }
            return {
                text,
                offset: segment.start,
                duration: Math.max(0, segment.end - segment.start),
                ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
            }
        })
        .filter((segment): segment is TranscriptSegment => segment != null)

    if (segments.length > 0) {
        return { [language]: segments }
    }

    const text = transcription.text?.trim()
    if (!text) {
        return null
    }

    return {
        [language]: [
            {
                text,
                offset: 0,
                duration: Math.max(
                    0,
                    transcription.transcription_info?.duration ?? 0,
                ),
            },
        ],
    }
}

export function mapEmptyTranscriptSegments(
    transcription: MediaTranscriptionResponse,
): NonNullable<VideoMediaEntry['transcript']> {
    const language = normalizeTranscriptLanguage(
        transcription.transcription_info?.language,
    )
    return { [language]: [] }
}

export function isMissingAudioProviderError(
    transcription: MediaTranscriptionResponse | null | undefined,
): boolean {
    return transcription?.provider_error?.code === 'MISSING_AUDIO_STREAM'
}

export function hasResolvedVideoTranscript(video: VideoMediaEntry): boolean {
    // A stored transcript lives in object storage behind `transcript_ref`.
    if (
        isTranscriptBodyRef(video.transcript_ref) &&
        video.transcript_ref.languages.length > 0
    ) {
        return true
    }
    if (!video.transcript || typeof video.transcript !== 'object') {
        return false
    }

    return Object.entries(video.transcript).some(
        ([language, segments]) =>
            language !== 'speakerIds' &&
            Array.isArray(segments) &&
            segments.some((segment) => segment.text?.trim()),
    )
}

export function getLinkedInTranscriptSourceCandidates(
    video: VideoMediaEntry,
): string[] {
    return [
        ...new Set(
            [video.audio_url, video.original_url]
                .map((url) => url?.trim())
                .filter((url): url is string => !!url),
        ),
    ]
}

export function buildLinkedInProfileSaveEntity(
    metadata: Partial<LinkedInContentEntity>,
):
    | (Partial<LinkedInProfileContentEntity> & {
          type: 'linkedinProfile'
          external_id: string
      })
    | null {
    const externalId = getPreferredString(
        metadata.author_url,
        metadata.author_id,
        metadata.author_handle,
    )
    const authorName = getPreferredString(metadata.author_name)

    if (!externalId || !authorName) {
        return null
    }

    const authorAvatarUrl = getPreferredString(metadata.author_avatar_url)
    const media = authorAvatarUrl
        ? [{ type: 'avatar' as const, original_url: authorAvatarUrl }]
        : undefined

    return {
        type: 'linkedinProfile',
        external_id: externalId,
        title: authorName,
        author_name: authorName,
        ...(metadata.author_handle?.trim()
            ? { author_handle: metadata.author_handle.trim() }
            : {}),
        ...(metadata.author_id?.trim()
            ? { author_id: metadata.author_id.trim() }
            : {}),
        ...(metadata.author_url?.trim()
            ? { url: metadata.author_url.trim() }
            : {}),
        ...(authorAvatarUrl ? { author_avatar_url: authorAvatarUrl } : {}),
        ...(metadata.author_follower_count != null
            ? { follower_count: metadata.author_follower_count }
            : {}),
        ...(media ? { media } : {}),
    }
}

type MediaTranscriptionResponse = Awaited<
    ReturnType<
        FunctionHandlerDeps['services']['mediaTranscription']['transcribeMediaUrl']
    >
>
