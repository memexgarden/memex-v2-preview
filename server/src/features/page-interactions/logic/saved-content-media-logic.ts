import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import { isDurationPricedVideo } from '@app/common/features/entitlements/constants'
import type {
    FunctionHandlerDeps,
    TranscribeSavedContentMedia,
} from '../../../functions/types'
import { mediaEntryHasStoredTranscript } from '../utils/has-stored-transcript'
import { getMediaDurationMs } from '../utils/media-transcription-processing-queue'

type MediaTranscriptionResponse = Awaited<
    ReturnType<
        FunctionHandlerDeps['services']['mediaTranscription']['transcribeMediaUrl']
    >
>

const TRANSCRIPT_LANGUAGE_ALIAS_TO_ISO: Record<string, string> = {
    en: 'en',
    eng: 'en',
    english: 'en',
}

function normalizeTranscriptLanguage(language?: string): string {
    const normalized = language?.trim().toLowerCase().replace(/_/g, '-') ?? ''
    if (!normalized) {
        return 'en'
    }

    const directMatch = TRANSCRIPT_LANGUAGE_ALIAS_TO_ISO[normalized]
    if (directMatch) {
        return directMatch
    }

    const baseLanguage = normalized.split('-')[0]
    return baseLanguage || 'en'
}

function mapTranscriptSegments(
    transcription: MediaTranscriptionResponse,
): Record<string, TranscriptSegment[]> | null {
    const language = normalizeTranscriptLanguage(
        transcription.transcription_info?.language,
    )
    const segments = (transcription.segments ?? [])
        .map((segment) => ({
            text: segment.text,
            offset: segment.start,
            duration: Math.max(0, segment.end - segment.start),
            ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
        }))
        .filter((segment) => segment.text.trim().length > 0)

    if (segments.length > 0) {
        return { [language]: segments }
    }

    const fullText = transcription.text?.trim()
    return fullText
        ? {
              [language]: [
                  {
                      text: fullText,
                      offset: 0,
                      duration: 0,
                  },
              ],
          }
        : null
}

function getRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function getString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

function getTranscriptCandidateUrls(params: {
    media: Record<string, unknown>
    urls: string[]
}): string[] {
    return [
        ...params.urls,
        getString(params.media.audio_url),
        getString(params.media.original_url),
    ].filter((url, index, urls): url is string => {
        return Boolean(url && urls.indexOf(url) === index)
    })
}

// Signed CDN URLs (Instagram, for example) change host and signature on every
// save while the file path stays the same, so the path identifies the media.
function getMediaUrlIdentity(url: string): string {
    try {
        const { pathname } = new URL(url)
        return pathname.length > 1 ? pathname : url
    } catch {
        return url
    }
}

function mediaMatchesQueuedTarget(params: {
    media: Record<string, unknown>
    urls: string[]
}): boolean {
    const currentIdentities = [
        getString(params.media.audio_url),
        getString(params.media.original_url),
    ]
        .filter((url): url is string => Boolean(url))
        .map(getMediaUrlIdentity)
    return params.urls.some((url) =>
        currentIdentities.includes(getMediaUrlIdentity(url)),
    )
}

function countTranscriptSegments(transcript: Record<string, unknown>): number {
    return Object.values(transcript).reduce<number>(
        (count, value) => count + (Array.isArray(value) ? value.length : 0),
        0,
    )
}

function getTranscriptionDurationMs(
    transcription: MediaTranscriptionResponse,
): number | undefined {
    const duration = transcription.transcription_info?.duration
    return typeof duration === 'number' &&
        Number.isFinite(duration) &&
        duration > 0
        ? Math.round(duration * 1000)
        : undefined
}

export class SavedContentMediaLogic {
    constructor(
        private readonly deps: {
            storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'>
            hydrateBodies: FunctionHandlerDeps['storage']['contentBodies']['hydrateBodies']
            selfHosted: boolean
        },
    ) {}

    async transcribeAndPersistContentMedia(params: {
        userId: string | null
        transcribe: TranscribeSavedContentMedia
        contentEntityId: string
        contentType: string
        mediaIndex: number
        urls: string[]
        skipBilling?: boolean
        processingRequestId?: string
    }): Promise<
        | {
              status: 'completed' | 'already-completed' | 'empty'
              transcriptTextLength: number
              segmentCount: number
              usedUrl?: string
              language?: string | null
              duration?: number | null
          }
        | { status: 'superseded'; reason: string }
    > {
        const storedEntity =
            await this.deps.storage.pageInteractions.getStoredContentEntity({
                contentEntityId: params.contentEntityId,
            })
        if (!storedEntity) {
            throw new Error(
                `Content entity ${params.contentEntityId} not found`,
            )
        }

        const metadata = getRecord(storedEntity.metadata) ?? {}
        const media = Array.isArray(metadata.media) ? metadata.media : []
        const targetMedia = getRecord(media[params.mediaIndex])
        if (!targetMedia) {
            return {
                status: 'superseded',
                reason: `Content entity ${params.contentEntityId} no longer has a media item at index ${params.mediaIndex}`,
            }
        }
        if (
            !mediaMatchesQueuedTarget({
                media: targetMedia,
                urls: params.urls,
            })
        ) {
            return {
                status: 'superseded',
                reason: `Media item at index ${params.mediaIndex} was replaced after this transcription was queued`,
            }
        }

        if (mediaEntryHasStoredTranscript(targetMedia)) {
            const storedMedia = await this.deps.hydrateBodies(
                { media: [targetMedia] },
                { transcripts: true },
            )
            const transcript = getRecord(storedMedia.media[0]?.transcript) ?? {}
            return {
                status: 'already-completed',
                transcriptTextLength: 0,
                segmentCount: countTranscriptSegments(transcript),
            }
        }

        const candidates = getTranscriptCandidateUrls({
            media: targetMedia,
            urls: params.urls,
        })
        // A self-hosted library has no up-front charge. Each video pays
        // only its share of the carousel price, in media order.
        const { selfHosted } = this.deps
        const otherVideoSeconds = isDurationPricedVideo(params.contentType)
            ? media.reduce<number>((seconds, entry, index) => {
                  if (
                      index === params.mediaIndex ||
                      (selfHosted && index > params.mediaIndex) ||
                      getRecord(entry)?.type !== 'video'
                  ) {
                      return seconds
                  }
                  return seconds + (getMediaDurationMs(entry) ?? 0) / 1000
              }, 0)
            : undefined
        const result = await params.transcribe({
            urls: candidates,
            billing:
                params.skipBilling || !params.userId
                    ? undefined
                    : {
                          userId: params.userId,
                          action: 'media_transcription',
                          details: {
                              contentEntityId: params.contentEntityId,
                              contentType: params.contentType,
                              mediaIndex: params.mediaIndex,
                              otherVideoSeconds,
                              processingRequestId: params.processingRequestId,
                          },
                      },
            mediaDurationMs: getMediaDurationMs(targetMedia),
            transcriptionQuality:
                params.contentType === 'instagram' ? 'cheap' : undefined,
            mapResult: mapTranscriptSegments,
        })

        if (!result) {
            throw new Error('Media transcription had no usable candidate URLs')
        }

        if (result.status === 'empty') {
            const durationMs =
                getMediaDurationMs(targetMedia) ??
                getTranscriptionDurationMs(result.transcription)
            await this.deps.storage.pageInteractions.patchContentEntityMediaEntry(
                {
                    contentEntityId: params.contentEntityId,
                    mediaIndex: params.mediaIndex,
                    patch: {
                        ...(durationMs != null
                            ? { duration_ms: durationMs }
                            : {}),
                        transcript_status: 'empty',
                    },
                },
            )
            return {
                status: 'empty',
                transcriptTextLength: 0,
                segmentCount: 0,
                usedUrl: result.usedUrl,
                language:
                    result.transcription.transcription_info?.language ?? null,
                duration:
                    result.transcription.transcription_info?.duration ?? null,
            }
        }

        const transcript = result.mappedResult
        const durationMs =
            getMediaDurationMs(targetMedia) ??
            getTranscriptionDurationMs(result.transcription)
        await this.deps.storage.pageInteractions.patchContentEntityMediaEntry({
            contentEntityId: params.contentEntityId,
            mediaIndex: params.mediaIndex,
            patch: {
                audio_url: result.usedUrl,
                ...(durationMs != null ? { duration_ms: durationMs } : {}),
                transcript,
                transcript_status: 'available',
            },
        })

        const segmentCount = Object.values(transcript).reduce(
            (count, value) => count + (Array.isArray(value) ? value.length : 0),
            0,
        )
        const transcriptTextLength = Object.values(transcript).reduce(
            (count, value) =>
                count +
                (Array.isArray(value)
                    ? value.reduce(
                          (segmentCount, segment) =>
                              segmentCount +
                              (typeof segment.text === 'string'
                                  ? segment.text.length
                                  : 0),
                          0,
                      )
                    : 0),
            0,
        )

        return {
            status: 'completed',
            transcriptTextLength,
            segmentCount,
            usedUrl: result.usedUrl,
            language: result.transcription.transcription_info?.language ?? null,
            duration: result.transcription.transcription_info?.duration ?? null,
        }
    }
}
