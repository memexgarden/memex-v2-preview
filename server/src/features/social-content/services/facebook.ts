import type { FacebookServiceInterface } from '~/features/facebook/types'
import { SocialContentProviderError } from './provider-config'
import {
    asRecord,
    firstValue,
    firstString,
    extractProviderPost,
    normalizeMediaEntries,
    normalizeEpochSeconds,
} from './payload-helpers'
import type { AcquireSocialContent } from '../types'

function toFacebookPostPayload(payload: unknown, sourceUrl: string): unknown {
    const facebook = asRecord(firstValue(payload, ['facebook']))
    if (facebook) {
        return { results: facebook }
    }
    const post = extractProviderPost(payload)
    if (!post) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing a Facebook post',
        })
    }
    const author = asRecord(firstValue(post, ['author', 'owner', 'user'])) ?? {}
    const content = asRecord(post.content) ?? {}
    const extension = asRecord(post.ext) ?? {}
    const postId = firstString(post, ['id', 'post_id'])
    const authorId =
        firstString(author, [
            'id',
            'user_id',
            'username',
            'handle',
            'display_name',
            'name',
        ]) ?? firstString(extension, ['author_id'])
    if (!postId || !authorId) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing Facebook post identity',
        })
    }
    const contentMediaValue = firstValue(content, ['media_urls', 'mediaUrls'])
    const contentMediaEntries = Array.isArray(contentMediaValue)
        ? contentMediaValue
        : contentMediaValue != null
          ? [contentMediaValue]
          : []
    const media = [
        ...normalizeMediaEntries(post),
        ...contentMediaEntries.map((url) => ({ type: 'image', url })),
    ]
    const images = media.flatMap((entry) => {
        const type = firstString(entry, [
            'kind',
            'type',
            'media_type',
        ])?.toLowerCase()
        const url = firstString(entry, ['image_url', 'url', 'src'])
        return url && type !== 'video' ? [url] : []
    })
    const videos = media.flatMap((entry) => {
        const type = firstString(entry, [
            'kind',
            'type',
            'media_type',
        ])?.toLowerCase()
        const url = firstString(entry, [
            'video_url',
            'play_url',
            'download_url',
            'url',
        ])
        if (
            !url ||
            (type &&
                type !== 'video' &&
                !('video_url' in entry && entry.video_url))
        )
            return []
        return [
            {
                id: firstString(entry, ['id', 'video_id']),
                url,
                thumbnail: firstString(entry, [
                    'thumbnail_url',
                    'image_url',
                    'thumb',
                ]),
            },
        ]
    })
    const primaryVideo = videos[0]
    return {
        results: {
            post_id: postId,
            video_id:
                primaryVideo?.id ?? firstString(post, ['video_id', 'videoId']),
            url: firstString(post, ['url', 'permalink']) ?? sourceUrl,
            message:
                firstString(content, ['text', 'caption', 'description']) ??
                firstString(post, ['text', 'caption', 'description']) ??
                '',
            timestamp: normalizeEpochSeconds(
                firstValue(post, ['published_at', 'timestamp', 'created_at']),
            ),
            author: {
                id: authorId,
                name:
                    firstString(author, ['display_name', 'name', 'username']) ??
                    authorId,
                profile_picture_url: firstString(author, [
                    'avatar_url',
                    'profile_picture_url',
                    'avatar',
                ]),
            },
            image: images[0],
            album_preview: images.slice(1).map((url) => ({
                type: 'photo',
                image_file_uri: url,
            })),
            thumbnail_uri: primaryVideo?.thumbnail,
            video_representations: primaryVideo
                ? [
                      {
                          mime_type: 'audio/mp4',
                          bandwidth: 0,
                          base_url: primaryVideo.url,
                      },
                  ]
                : [],
        },
    }
}

export function wrapFacebookService(params: {
    acquire: AcquireSocialContent
    legacy: FacebookServiceInterface
}): FacebookServiceInterface {
    return {
        fetchPost: async (postUrl) =>
            toFacebookPostPayload(
                await params.acquire('facebook-post', { url: postUrl }),
                postUrl,
            ),
        fetchRemoteAsset: (sourceUrl) =>
            params.legacy.fetchRemoteAsset(sourceUrl),
    }
}
