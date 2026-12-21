import type { TiktokServiceInterface } from '~/features/tiktok/types'
import { SocialContentProviderError } from './provider-config'
import {
    asRecord,
    getVideoDurationSeconds,
    firstValue,
    firstString,
    extractProviderPost,
    normalizeMediaEntries,
    tiktokUrl,
} from './payload-helpers'
import type { AcquireSocialContent } from '../types'

function toTiktokPayload(payload: unknown, videoId: string): unknown {
    const tiktok = asRecord(firstValue(payload, ['tiktok']))
    if (tiktok) {
        const video = asRecord(tiktok.video)
        if (video) {
            return {
                itemInfo: {
                    itemStruct: {
                        ...tiktok,
                        video: {
                            ...video,
                            duration: getVideoDurationSeconds(video),
                        },
                    },
                },
            }
        }
        return { itemInfo: { itemStruct: tiktok } }
    }
    const source = extractProviderPost(payload) ?? asRecord(payload) ?? {}
    const content = asRecord(source.content) ?? {}
    const author =
        asRecord(firstValue(source, ['author', 'user', 'owner'])) ?? {}
    const contentMediaValue = firstValue(content, ['media_urls', 'mediaUrls'])
    const contentMediaEntries = Array.isArray(contentMediaValue)
        ? contentMediaValue
        : contentMediaValue != null
          ? [contentMediaValue]
          : []
    const media = [
        ...normalizeMediaEntries(source),
        ...contentMediaEntries.map((url) => ({ type: 'video', url })),
    ]
    const videoMedia =
        media.find(
            (entry) =>
                firstString(entry, [
                    'kind',
                    'type',
                    'media_type',
                ])?.toLowerCase() === 'video',
        ) ??
        media[0] ??
        {}
    const thumbnailMedia =
        media.find(
            (entry) =>
                firstString(entry, ['role'])?.toLowerCase() === 'thumbnail',
        ) ??
        media.find(
            (entry) =>
                firstString(entry, [
                    'kind',
                    'type',
                    'media_type',
                ])?.toLowerCase() === 'image',
        ) ??
        {}
    const videoUrl =
        firstString(content, ['media_urls', 'mediaUrls']) ??
        firstString(source, ['video_url', 'play_url', 'download_url']) ??
        firstString(videoMedia, ['video_url', 'play_url', 'url'])
    const coverUrl =
        firstString(content, ['thumbnail_url', 'thumbnailUrl']) ??
        firstString(source, ['thumbnail_url', 'cover_url', 'cover']) ??
        firstString(thumbnailMedia, [
            'thumbnail_url',
            'cover_url',
            'thumb',
            'url',
        ])
    if (!videoUrl || !coverUrl) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing TikTok video media',
        })
    }
    return {
        itemInfo: {
            itemStruct: {
                id: firstString(source, ['id', 'video_id']) ?? videoId,
                desc:
                    firstString(content, ['text', 'caption', 'description']) ??
                    firstString(source, ['description', 'caption', 'text']) ??
                    '',
                author: {
                    id:
                        firstString(author, ['id', 'user_id']) ??
                        firstString(author, ['username', 'handle']),
                    uniqueId: firstString(author, ['username', 'handle']),
                    nickname: firstString(author, ['name', 'display_name']),
                    signature: firstString(author, ['bio', 'description']),
                    avatarMedium: firstString(author, [
                        'avatar_url',
                        'profile_picture_url',
                    ]),
                },
                video: {
                    playAddr: videoUrl,
                    originCover: coverUrl,
                    duration:
                        getVideoDurationSeconds(videoMedia) ??
                        getVideoDurationSeconds(content) ??
                        getVideoDurationSeconds(source),
                },
                music: {
                    playUrl: firstString(source, ['audio_url', 'music_url']),
                },
            },
        },
    }
}

export function wrapTiktokService(params: {
    acquire: AcquireSocialContent
    legacy: TiktokServiceInterface
}): TiktokServiceInterface {
    return {
        fetchPostDetail: async (videoId) =>
            toTiktokPayload(
                await params.acquire('tiktok-post', {
                    url: tiktokUrl(videoId),
                }),
                videoId,
            ),
        fetchRemoteAsset: (sourceUrl) =>
            params.legacy.fetchRemoteAsset(sourceUrl),
        fetchSubtitle: (subtitleUrl) =>
            params.legacy.fetchSubtitle(subtitleUrl),
    }
}
