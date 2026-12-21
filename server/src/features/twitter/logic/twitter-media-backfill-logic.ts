import { Logic } from '@app/common/features/core/logic/logic'
import type {
    ImageMediaEntry,
    TweetContentEntity,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import { getGlobalImageAssetPath } from '~/utils/image-url'
import type { BackendLogicProps } from '../../../functions/types'
import type { TwitterContentEnrichmentCollaborators } from '../content-enrichment'
import {
    hasTranscript,
    isNonEmptyString,
    type TwitterMediaBackfillPlan,
} from '../utils/backfill-legacy-media'
import {
    isPreferredTwitterTranscriptHlsUrl,
    isTwitterDirectVideoHlsPlaylistUrl,
    normalizeStoredTwitterTranscriptSourceUrl,
} from '../utils/transcript-source-urls'

type TranscriptionMethod =
    TwitterContentEnrichmentCollaborators['transcribeMediaUrlCandidatesWithBilling']
type TranscriptCandidateParams = Parameters<TranscriptionMethod>[0]
type BackfillTranscript = Record<string, TranscriptSegment[]>

type TwitterMediaBackfillLogicProps = BackendLogicProps<
    'twitter',
    'twitter'
> & {
    analyzeImage(path: string): Promise<string | undefined>
    transcribeMediaUrlCandidates(
        params: Omit<
            TranscriptCandidateParams,
            'deps' | 'mapResult' | 'transcriptionWorkflow'
        > & {
            mapResult(
                transcription: Parameters<
                    TranscriptCandidateParams['mapResult']
                >[0],
            ): BackfillTranscript
        },
    ): Promise<
        | {
              status: 'success'
              mappedResult: BackfillTranscript
              usedUrl: string
          }
        | { status: 'empty'; usedUrl: string }
        | null
    >
}

function getTranscriptUrlPriorityScore(url: string): number {
    if (isPreferredTwitterTranscriptHlsUrl(url)) {
        return 0
    }

    if (/\.(?:mp4|m4a|m4s)(?:$|\?)/i.test(url)) {
        return 1
    }

    if (isTwitterDirectVideoHlsPlaylistUrl(url)) {
        return 2
    }

    return 3
}

function sortTranscriptSourceCandidates(
    urls: Array<string | null | undefined>,
): string[] {
    const normalized = urls
        .map((url) => url?.trim())
        .filter((url): url is string => !!url)
        .map((url, index) => ({
            index,
            score: getTranscriptUrlPriorityScore(url),
            url,
        }))

    normalized.sort((left, right) => {
        if (left.score !== right.score) {
            return left.score - right.score
        }

        return left.index - right.index
    })

    return [...new Set(normalized.map((candidate) => candidate.url))]
}

const TRANSCRIPT_LANGUAGE_ALIAS_TO_ISO: Record<string, string> = {
    ar: 'ar',
    arabic: 'ar',
    de: 'de',
    german: 'de',
    en: 'en',
    eng: 'en',
    english: 'en',
    es: 'es',
    espanol: 'es',
    fr: 'fr',
    french: 'fr',
    hi: 'hi',
    hindi: 'hi',
    id: 'id',
    indonesian: 'id',
    it: 'it',
    italian: 'it',
    ja: 'ja',
    japanese: 'ja',
    ko: 'ko',
    korean: 'ko',
    nl: 'nl',
    dutch: 'nl',
    pl: 'pl',
    polish: 'pl',
    pt: 'pt',
    portuguese: 'pt',
    ru: 'ru',
    russian: 'ru',
    tr: 'tr',
    turkish: 'tr',
    vi: 'vi',
    vietnamese: 'vi',
    zh: 'zh',
    chinese: 'zh',
    mandarin: 'zh',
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
    if (!baseLanguage) {
        return 'en'
    }

    const baseMatch = TRANSCRIPT_LANGUAGE_ALIAS_TO_ISO[baseLanguage]
    if (baseMatch) {
        return baseMatch
    }

    return /^[a-z]{2,3}$/.test(baseLanguage) ? baseLanguage : normalized
}

function mapTranscriptSegments(transcription: {
    text?: string
    segments?: Array<{ text: string; start: number; end: number }>
    transcription_info?: { language?: string }
}): Record<string, TranscriptSegment[]> {
    const language = normalizeTranscriptLanguage(
        transcription.transcription_info?.language,
    )
    const segments = (transcription.segments ?? [])
        .map((segment) => ({
            text: segment.text,
            offset: segment.start,
            duration: Math.max(0, segment.end - segment.start),
        }))
        .filter((segment) => segment.text.trim().length > 0)

    if (!segments.length) {
        const fullText = transcription.text?.trim()
        if (fullText) {
            return {
                [language]: [
                    {
                        text: fullText,
                        offset: 0,
                        duration: 0,
                    },
                ],
            }
        }
    }

    return segments.length > 0 ? { [language]: segments } : {}
}

export class TwitterMediaBackfillLogic extends Logic<
    TwitterMediaBackfillLogicProps,
    Record<string, never>
> {
    constructor(deps: TwitterMediaBackfillLogicProps) {
        super({ deps, initialState: {} })
    }

    async materialize(params: {
        plan: TwitterMediaBackfillPlan
        dryRun?: boolean
        billing?: {
            userId: string
            action: string
            details?: Record<string, unknown>
        }
    }): Promise<TweetContentEntity['media']> {
        const preparedMedia: TweetContentEntity['media'] = []
        const preparedVideos: VideoMediaEntry[] = []

        for (const entry of params.plan.media) {
            if (entry.type === 'image') {
                preparedMedia.push(
                    await this.refreshTwitterImageEntry({
                        entry,
                        dryRun: params.dryRun,
                    }),
                )
                continue
            }

            if (entry.type !== 'video') {
                preparedMedia.push(entry)
                continue
            }

            const nextThumbnail = entry.thumbnail
                ? await this.refreshTwitterImageEntry({
                      entry: entry.thumbnail,
                      dryRun: params.dryRun,
                  })
                : undefined
            const videoKey = nextThumbnail?.original_url ?? entry.original_url
            const transcriptSourceUrl =
                (videoKey
                    ? params.plan.transcriptSourceUrlsByVideoKey[videoKey]
                    : undefined) ??
                normalizeStoredTwitterTranscriptSourceUrl(entry.audio_url)

            const preparedVideo: VideoMediaEntry = {
                ...entry,
                ...(transcriptSourceUrl
                    ? { audio_url: transcriptSourceUrl }
                    : {}),
                ...(nextThumbnail ? { thumbnail: nextThumbnail } : {}),
            }
            preparedVideos.push(preparedVideo)
            preparedMedia.push(preparedVideo)
        }

        if (params.dryRun || preparedVideos.length === 0) {
            return preparedMedia
        }

        const transcriptVideos = await this.enrichVideosWithTranscripts({
            videos: preparedVideos,
            transcriptSourceUrlsByVideoKey:
                params.plan.transcriptSourceUrlsByVideoKey,
            billing: params.billing,
        })
        let videoIndex = 0
        const enrichedMedia = preparedMedia.map((entry) => {
            if (entry.type !== 'video') {
                return entry
            }

            const nextVideo = transcriptVideos[videoIndex]
            videoIndex += 1
            return nextVideo ?? entry
        })

        for (const entry of enrichedMedia) {
            if (entry.type !== 'video') {
                continue
            }

            const videoKey = entry.thumbnail?.original_url ?? entry.original_url
            const expectedTranscriptSource = videoKey
                ? params.plan.transcriptSourceUrlsByVideoKey[videoKey]
                : undefined

            if (expectedTranscriptSource && !hasTranscript(entry)) {
                throw new Error(
                    `Twitter video transcription did not produce transcript content for ${expectedTranscriptSource}`,
                )
            }
        }

        return enrichedMedia
    }

    private async refreshTwitterImageEntry(params: {
        entry: ImageMediaEntry
        dryRun?: boolean
    }): Promise<ImageMediaEntry> {
        if (!isNonEmptyString(params.entry.asset_id)) {
            throw new Error('Twitter media image entry is missing asset_id')
        }
        if (!isNonEmptyString(params.entry.original_url)) {
            throw new Error('Twitter media image entry is missing original_url')
        }

        const assetId = params.entry.asset_id.trim()
        const nextEntry: ImageMediaEntry = {
            ...params.entry,
            asset_id: assetId,
            original_url: params.entry.original_url.trim(),
        }

        if (params.dryRun) {
            return nextEntry
        }

        await this.uploadTwitterImageAsset({
            media: nextEntry,
        })
        const description = await this.deps.analyzeImage(
            getGlobalImageAssetPath(assetId),
        )

        if (!description?.trim()) {
            throw new Error(
                `Twitter image analysis returned empty description for ${nextEntry.original_url}`,
            )
        }

        return {
            ...nextEntry,
            description: description.trim(),
        }
    }

    private async uploadTwitterImageAsset(params: {
        media: ImageMediaEntry
    }): Promise<{ bytes: Uint8Array; contentType: string }> {
        if (!params.media.asset_id?.trim()) {
            throw new Error('Twitter image media asset_id is required')
        }
        if (!params.media.original_url?.trim()) {
            throw new Error('Twitter image media original_url is required')
        }

        const asset = await this.deps.services.twitter.fetchRemoteImageAsset(
            params.media.original_url,
        )
        await this.deps.storage.twitter.uploadImageAsset({
            objectPath: getGlobalImageAssetPath(params.media.asset_id),
            bytes: asset.bytes,
            contentType: asset.contentType,
        })

        return asset
    }

    private async enrichVideosWithTranscripts(params: {
        videos: VideoMediaEntry[]
        transcriptSourceUrlsByVideoKey: Record<string, string>
        billing?: {
            userId: string
            action: string
            details?: Record<string, unknown>
        }
    }): Promise<VideoMediaEntry[]> {
        const enrichedVideos: VideoMediaEntry[] = []

        for (const video of params.videos) {
            const videoKey = video.thumbnail?.original_url ?? video.original_url
            const transcriptSourceUrl =
                (videoKey
                    ? params.transcriptSourceUrlsByVideoKey[videoKey]
                    : undefined) ||
                normalizeStoredTwitterTranscriptSourceUrl(video.audio_url)

            if (!transcriptSourceUrl?.trim()) {
                enrichedVideos.push(video)
                continue
            }

            const transcriptSourceCandidates = sortTranscriptSourceCandidates([
                transcriptSourceUrl,
                video.audio_url,
                video.original_url,
            ])
            const transcriptionResult =
                await this.deps.transcribeMediaUrlCandidates({
                    urls: transcriptSourceCandidates,
                    billing: params.billing
                        ? {
                              userId: params.billing.userId,
                              action: params.billing.action,
                              details: {
                                  ...params.billing.details,
                                  videoUrl: video.original_url,
                                  videoThumbnailUrl:
                                      video.thumbnail?.original_url,
                              },
                          }
                        : undefined,
                    mapResult: mapTranscriptSegments,
                })
            const transcript =
                transcriptionResult?.status === 'success'
                    ? transcriptionResult.mappedResult
                    : {}

            if (!Object.keys(transcript).length) {
                throw new Error(
                    `Twitter video transcription returned no usable transcript content for ${
                        transcriptionResult?.usedUrl ?? transcriptSourceUrl
                    }`,
                )
            }

            const usedTranscriptSourceUrl =
                transcriptionResult?.status === 'success'
                    ? transcriptionResult.usedUrl
                    : transcriptSourceUrl

            enrichedVideos.push({
                ...video,
                ...(usedTranscriptSourceUrl
                    ? { audio_url: usedTranscriptSourceUrl }
                    : {}),
                transcript,
            })
        }

        return enrichedVideos
    }
}
