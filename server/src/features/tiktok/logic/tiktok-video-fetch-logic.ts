import type {
    SocialPostMediaEntry,
    TiktokContentEntity,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import type { TranscriptSegment } from '@app/common/features/youtube/types'
import { getTiktokMediaAssetPath } from '../utils/asset-paths'
import { parseWebVttTranscript } from '../utils/parse-webvtt-transcript'
import { mapSharedContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import { normalizeLocalizedTranscriptMap } from '@app/common/features/youtube/utils/localized-metadata'
import { arrayBufferToBase64 } from '@app/common/utils/blob-utils'
import { isTranscriptBodyRef } from '@app/common/features/content-bodies/utils'
import type {
    TiktokVideoFetchDeps,
    GetTiktokVideoCoreDataOptions,
} from '../types'
import {
    extractPrimaryTiktokVideoEntry,
    extractTiktokImageMediaEntries,
    extractTiktokVideoThumbnailEntries,
    normalizeTiktokMediaEntries,
} from '@app/common/features/tiktok/utils/media'
import { SaveInsufficientCreditsError } from '@app/common/features/entitlements/save-insufficient-credits-error'

type TiktokApiObject = Record<string, unknown>

const asObject = (value: unknown): TiktokApiObject | null =>
    value && typeof value === 'object' && !Array.isArray(value)
        ? (value as TiktokApiObject)
        : null

const asString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined

function getFirstUrlFromUrlList(value: unknown): string | undefined {
    if (!Array.isArray(value)) {
        return undefined
    }

    for (const url of value) {
        const normalizedUrl = asString(url)
        if (normalizedUrl) {
            return normalizedUrl
        }
    }

    return undefined
}

function getVideoPlayAddressUrl(
    video: TiktokApiObject | null,
): string | undefined {
    return getFirstUrlFromUrlList(asObject(video?.PlayAddrStruct)?.UrlList)
}

function getMediumQualityVideoUrl(
    video: TiktokApiObject | null,
): string | undefined {
    const bitrateInfo = Array.isArray(video?.bitrateInfo)
        ? video.bitrateInfo
        : Array.isArray(video?.bitrateInfos)
          ? video.bitrateInfos
          : []

    const variants = bitrateInfo
        .map((entry) => {
            const bitrateEntry = asObject(entry)
            const playAddr = asObject(bitrateEntry?.PlayAddr)
            const url = getFirstUrlFromUrlList(playAddr?.UrlList)
            const bitrate =
                typeof bitrateEntry?.Bitrate === 'number'
                    ? bitrateEntry.Bitrate
                    : typeof bitrateEntry?.Bitrate === 'string'
                      ? Number(bitrateEntry.Bitrate)
                      : Number.NaN

            return {
                bitrate,
                url,
            }
        })
        .filter(
            (
                variant,
            ): variant is {
                bitrate: number
                url: string
            } => Number.isFinite(variant.bitrate) && !!variant.url,
        )
        .sort((a, b) => b.bitrate - a.bitrate)

    if (variants.length === 0) {
        return undefined
    }

    return variants[Math.floor(variants.length / 2)]?.url
}

function getTiktokVideoFileUrl(params: {
    video: TiktokApiObject | null
    existingOriginalUrl?: string
}): string {
    const candidateUrls = [
        getMediumQualityVideoUrl(params.video),
        getVideoPlayAddressUrl(params.video),
        asString(params.video?.playAddr),
        asString(params.video?.downloadAddr),
        params.existingOriginalUrl,
    ]

    for (const candidateUrl of candidateUrls) {
        if (!candidateUrl) {
            continue
        }
        return candidateUrl
    }

    throw new Error('TikTok API response missing playable video URL')
}

function getTiktokAudioUrl(params: {
    itemStruct: TiktokApiObject
    existingPrimaryVideo?: VideoMediaEntry | null
}): string | undefined {
    const music = asObject(params.itemStruct.music)
    return (
        asString(music?.playUrl) ??
        asString(music?.play_url) ??
        params.existingPrimaryVideo?.audio_url?.trim() ??
        params.existingPrimaryVideo?.audio_file?.original_url?.trim() ??
        undefined
    )
}

function normalizeTranscriptLanguage(language?: string): string {
    const normalized = language?.trim().toLowerCase() ?? ''
    if (!normalized) {
        return 'en'
    }
    if (normalized === 'english') {
        return 'en'
    }
    return normalized
}

function mapTranscript(
    transcription: Awaited<
        ReturnType<TiktokVideoFetchDeps['transcribeMediaUrl']>
    >,
): VideoMediaEntry['transcript'] {
    const language = normalizeTranscriptLanguage(
        transcription.transcription_info?.language,
    )
    const segments =
        transcription.segments
            ?.map((segment) => ({
                text: segment.text,
                offset: segment.start,
                duration: Math.max(0, segment.end - segment.start),
            }))
            .filter((segment) => segment.text.trim().length > 0) ?? []

    if (segments.length > 0) {
        return normalizeLocalizedTranscriptMap(
            { [language]: segments },
            { defaultLanguage: language },
        )
    }

    const text = transcription.text?.trim()
    if (!text) {
        return undefined
    }

    return {
        [language]: [
            {
                text,
                offset: 0,
                duration: 0,
            },
        ],
    }
}

const normalizeContentType = (value: string | null): string =>
    value?.split(';')[0].trim().toLowerCase() || 'image/jpeg'

function hasTranscript(
    transcript: VideoMediaEntry['transcript'] | undefined,
): transcript is NonNullable<VideoMediaEntry['transcript']> {
    return transcript != null && Object.keys(transcript).length > 0
}

function mergeAuthor(params: {
    currentAuthor: Partial<TiktokContentEntity['author']> | undefined
    authorId: string
    authorKey: string
    authorUniqueId?: string
    avatarSourceUrl?: string
    author: TiktokApiObject | null
}): TiktokContentEntity['author'] {
    const signature =
        asString(params.author?.signature) ?? params.currentAuthor?.signature
    const avatarMedium =
        params.avatarSourceUrl ?? params.currentAuthor?.avatarMedium
    const nickname =
        asString(params.author?.nickname) ?? params.currentAuthor?.nickname
    const uniqueId = params.authorUniqueId ?? params.currentAuthor?.uniqueId

    return {
        key: params.authorKey,
        id: params.authorId,
        ...(signature ? { signature } : {}),
        ...(avatarMedium ? { avatarMedium } : {}),
        ...(params.currentAuthor?.avatarImg
            ? { avatarImg: params.currentAuthor.avatarImg }
            : {}),
        ...(nickname ? { nickname } : {}),
        ...(uniqueId ? { uniqueId } : {}),
    }
}

function getTiktokMediaEntryKey(entry: SocialPostMediaEntry): string | null {
    if (entry.type === 'image') {
        return entry.asset_id ?? entry.original_url ?? null
    }

    return (
        entry.thumbnail?.asset_id ??
        entry.original_url ??
        entry.audio_url ??
        entry.audio_file?.original_url ??
        null
    )
}

export function needsTiktokMediaAnalysis(
    entity: Partial<TiktokContentEntity> | null | undefined,
): boolean {
    if (!entity) {
        return false
    }

    return [
        ...extractTiktokImageMediaEntries(entity),
        ...extractTiktokVideoThumbnailEntries(entity),
    ].some((image) => !asString(image.description))
}

export class TiktokVideoFetchLogic {
    constructor(
        private readonly deps: TiktokVideoFetchDeps & { isEmulator: boolean },
    ) {}

    private async uploadRemoteAsset(params: {
        sourceUrl: string
        assetPath: string
    }): Promise<void> {
        const asset = await this.deps.services.tiktok.fetchRemoteAsset(
            params.sourceUrl,
        )
        await this.deps.storage.tiktok.uploadImageAsset({
            assetPath: params.assetPath,
            bytes: asset.bytes,
            contentType: asset.contentType,
        })
    }

    private async fetchEnglishSubtitleTranscript(
        video: TiktokApiObject,
    ): Promise<{
        transcript: VideoMediaEntry['transcript']
        error?: Error
    }> {
        const subtitleInfos = Array.isArray(video.subtitleInfos)
            ? video.subtitleInfos
            : []
        const englishSubtitle = subtitleInfos
            .map((subtitle) => asObject(subtitle))
            .find(
                (subtitle) => asString(subtitle?.LanguageCodeName) === 'eng-US',
            )

        const subtitleUrl =
            asString(englishSubtitle?.Url) ?? asString(englishSubtitle?.url)
        if (!subtitleUrl) {
            return {
                transcript: undefined,
            }
        }

        try {
            const subtitle =
                await this.deps.services.tiktok.fetchSubtitle(subtitleUrl)
            const segments = parseWebVttTranscript(subtitle)
            if (segments.length > 0) {
                return {
                    transcript: { en: segments },
                }
            }
        } catch (error) {
            return {
                transcript: undefined,
                error:
                    error instanceof Error ? error : new Error(String(error)),
            }
        }

        return {
            transcript: undefined,
        }
    }

    private async fetchTiktokTranscript(params: {
        video: TiktokApiObject
        primaryVideo: Pick<
            VideoMediaEntry,
            'audio_url' | 'audio_file' | 'original_url'
        >
        billingUserId?: string | null
    }): Promise<VideoMediaEntry['transcript']> {
        const candidateUrls = [
            params.primaryVideo.audio_url?.trim(),
            params.primaryVideo.audio_file?.original_url?.trim(),
            params.primaryVideo.original_url?.trim(),
        ]
        const errors: Error[] = []
        let insufficientCreditsError: SaveInsufficientCreditsError | null = null

        for (const candidateUrl of candidateUrls) {
            if (!candidateUrl) {
                continue
            }

            try {
                const transcription = await this.deps.transcribeMediaUrl({
                    url: candidateUrl,
                    billing: params.billingUserId
                        ? {
                              userId: params.billingUserId,
                              action: 'tiktok_video_transcription',
                          }
                        : null,
                })
                const transcript = mapTranscript(transcription)
                if (transcript && Object.keys(transcript).length > 0) {
                    return transcript
                }
            } catch (error) {
                if (error instanceof SaveInsufficientCreditsError) {
                    // Another URL for the same video would fail the same way.
                    insufficientCreditsError = error
                    break
                }
                errors.push(
                    error instanceof Error ? error : new Error(String(error)),
                )
            }
        }

        const subtitleResult = await this.fetchEnglishSubtitleTranscript(
            params.video,
        )
        if (subtitleResult.transcript) {
            return subtitleResult.transcript
        }

        if (insufficientCreditsError) {
            throw insufficientCreditsError
        }

        if (subtitleResult.error) {
            errors.push(subtitleResult.error)
        }

        if (errors.length > 0) {
            const messages = errors
                .map((error) => error.message.trim())
                .filter((message) => message.length > 0)
            const messageSuffix =
                messages.length > 0 ? `: ${messages.join('; ')}` : ''

            throw new Error(
                `Failed to fetch required TikTok transcript${messageSuffix}`,
                {
                    cause:
                        errors.length === 1
                            ? errors[0]
                            : new AggregateError(errors),
                },
            )
        }

        return undefined
    }

    async getTiktokVideoCoreData(
        videoId: string,
        options: GetTiktokVideoCoreDataOptions = {},
    ): Promise<TiktokContentEntity> {
        const deps = this.deps
        const payload = await deps.services.tiktok.fetchPostDetail(videoId)
        const itemInfo = asObject(payload)
        const itemStruct = asObject(asObject(itemInfo?.itemInfo)?.itemStruct)
        if (!itemStruct) {
            throw new Error('TikTok API response missing itemStruct')
        }

        const video = asObject(itemStruct.video)
        if (!video) {
            throw new Error('TikTok API response missing video payload')
        }
        const author = asObject(itemStruct.author)
        const coverUrl = asString(video.originCover)
        if (!coverUrl) {
            throw new Error('TikTok API response missing originCover')
        }

        const contentEntityId = await mapSharedContentIdDeterministic({
            type: 'tiktok',
            externalId: videoId,
        })

        const authorId =
            asString(author?.id) ?? asString(author?.uniqueId) ?? videoId
        const authorUniqueId = asString(author?.uniqueId)
        const authorKey =
            asString(author?.key) ??
            authorUniqueId ??
            asString(author?.id) ??
            authorId
        const avatarSourceUrl = asString(author?.avatarMedium)
        const shouldFetchTranscript = options.fetchTranscript ?? true
        const shouldUploadCoverAsset = options.uploadCoverAsset ?? true
        const existingMedia = normalizeTiktokMediaEntries(
            options.existingEntity,
        )
        const existingPrimaryVideo = extractPrimaryTiktokVideoEntry(
            options.existingEntity,
        )
        const existingPrimaryVideoKey = existingPrimaryVideo
            ? getTiktokMediaEntryKey(existingPrimaryVideo)
            : null
        const remainingMedia = existingMedia.filter((entry) => {
            const key = getTiktokMediaEntryKey(entry)
            return key == null || key !== existingPrimaryVideoKey
        })
        const coverAssetId = coverUrl
            ? (existingPrimaryVideo?.thumbnail?.asset_id ?? contentEntityId)
            : undefined
        const coverUploadPromise =
            shouldUploadCoverAsset && coverAssetId
                ? (async () => {
                      const coverAssetPath =
                          getTiktokMediaAssetPath(coverAssetId)
                      const hasStoredCoverAsset =
                          await deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath(
                              {
                                  deps,
                                  assetPath: coverAssetPath,
                              },
                          )

                      if (!hasStoredCoverAsset) {
                          await this.uploadRemoteAsset({
                              sourceUrl: coverUrl,
                              assetPath: coverAssetPath,
                          })
                      }
                  })()
                : Promise.resolve()

        // A transcript already in object storage is kept by its reference.
        const existingTranscriptRef = isTranscriptBodyRef(
            existingPrimaryVideo?.transcript_ref,
        )
            ? existingPrimaryVideo?.transcript_ref
            : undefined
        const transcriptPromise = hasTranscript(
            existingPrimaryVideo?.transcript,
        )
            ? Promise.resolve(existingPrimaryVideo.transcript)
            : existingTranscriptRef
              ? Promise.resolve(undefined)
              : shouldFetchTranscript
                ? this.fetchTiktokTranscript({
                      video,
                      primaryVideo: {
                          original_url: getTiktokVideoFileUrl({
                              video,
                              existingOriginalUrl:
                                  existingPrimaryVideo?.original_url,
                          }),
                          audio_url: getTiktokAudioUrl({
                              itemStruct,
                              existingPrimaryVideo,
                          }),
                          audio_file: existingPrimaryVideo?.audio_file,
                      },
                      billingUserId: options.billingUserId,
                  })
                : Promise.resolve(undefined)

        const [, transcript] = await Promise.all([
            coverUploadPromise,
            transcriptPromise,
        ])

        const videoUrl = getTiktokVideoFileUrl({
            video,
            existingOriginalUrl: existingPrimaryVideo?.original_url,
        })
        const audioUrl = getTiktokAudioUrl({
            itemStruct,
            existingPrimaryVideo,
        })
        const media: TiktokContentEntity['media'] = [
            {
                type: 'video',
                original_url: videoUrl,
                ...(audioUrl ? { audio_url: audioUrl } : {}),
                ...(coverAssetId || coverUrl
                    ? {
                          thumbnail: {
                              type: 'image' as const,
                              ...(coverAssetId
                                  ? { asset_id: coverAssetId }
                                  : {}),
                              original_url: coverUrl,
                              ...(existingPrimaryVideo?.thumbnail?.description
                                  ? {
                                        description:
                                            existingPrimaryVideo.thumbnail
                                                .description,
                                    }
                                  : {}),
                          },
                      }
                    : {}),
                ...(transcript ? { transcript } : {}),
                ...(!transcript && existingTranscriptRef
                    ? { transcript_ref: existingTranscriptRef }
                    : {}),
            },
            ...remainingMedia,
        ]

        return {
            id: contentEntityId,
            type: 'tiktok',
            external_id: videoId,
            description:
                asString(itemStruct.desc) ??
                options.existingEntity?.description ??
                '',
            author: mergeAuthor({
                currentAuthor: options.existingEntity?.author,
                authorId,
                authorKey,
                authorUniqueId,
                avatarSourceUrl,
                author,
            }),
            media,
            created_at: options.existingEntity?.created_at ?? Date.now(),
            updated_at: Date.now(),
        }
    }

    async analyzeSavedTiktokImageAsset(
        assetId: string,
    ): Promise<string | undefined> {
        const deps = this.deps
        const storagePath = `images/${getTiktokMediaAssetPath(assetId)}`

        const analyzeStoredAsset = async (
            transformedImageError?: unknown,
        ): Promise<string | undefined> => {
            let asset: { bytes: Uint8Array; contentType: string }
            try {
                asset =
                    await deps.storage.tiktok.downloadImageAsset(storagePath)
            } catch (error) {
                throw transformedImageError ?? error
            }

            const { content } = await deps.imageAnalysisWorkflow.analyzeImage({
                bytesBase64: arrayBufferToBase64(asset.bytes),
                mimeType: normalizeContentType(asset.contentType),
            })
            const normalized = content.trim()
            return normalized.length > 0 ? normalized : undefined
        }

        if (deps.isEmulator) {
            return analyzeStoredAsset()
        }

        try {
            return await deps.imageAnalysisWorkflow.analyzeTransformedStorageImage(
                {
                    path: storagePath,
                },
            )
        } catch (error) {
            return analyzeStoredAsset(error)
        }
    }
    async getTiktokVideoData(videoId: string): Promise<TiktokContentEntity> {
        return this.getTiktokVideoCoreData(videoId)
    }
}
