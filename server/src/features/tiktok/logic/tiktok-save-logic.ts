import type {
    SocialPostMediaEntry,
    TiktokContentEntity,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { mapSharedContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import {
    extractPrimaryTiktokVideoEntry,
    normalizeTiktokMediaEntries,
} from '@app/common/features/tiktok/utils/media'
import type { TiktokSaveWorkflow, TiktokServiceInterface } from '../types'

type TiktokApiObject = Record<string, unknown>

type GetTiktokVideoCoreDataOptions = {
    existingEntity?: Partial<TiktokContentEntity> | null
}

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

export class TiktokSaveLogic implements TiktokSaveWorkflow {
    constructor(private readonly deps: { tiktok: TiktokServiceInterface }) {}

    async getTiktokVideoCoreData(
        videoId: string,
        options: GetTiktokVideoCoreDataOptions = {},
    ): Promise<TiktokContentEntity> {
        const payload = await this.deps.tiktok.fetchPostDetail(videoId)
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
                ...(typeof video.duration === 'number' && video.duration > 0
                    ? { duration: video.duration }
                    : {}),
                ...(audioUrl ? { audio_url: audioUrl } : {}),
                thumbnail: {
                    type: 'image',
                    ...(existingPrimaryVideo?.thumbnail?.asset_id
                        ? { asset_id: existingPrimaryVideo.thumbnail.asset_id }
                        : {}),
                    original_url: coverUrl,
                    ...(existingPrimaryVideo?.thumbnail?.description
                        ? {
                              description:
                                  existingPrimaryVideo.thumbnail.description,
                          }
                        : {}),
                },
                ...(existingPrimaryVideo?.transcript
                    ? { transcript: existingPrimaryVideo.transcript }
                    : {}),
                ...(existingPrimaryVideo?.transcript_ref
                    ? { transcript_ref: existingPrimaryVideo.transcript_ref }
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
}
