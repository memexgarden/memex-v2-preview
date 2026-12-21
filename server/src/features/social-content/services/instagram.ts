import type { InstagramServiceInterface } from '~/features/instagram/types'
import {
    asRecord,
    getVideoDurationSeconds,
    asArray,
    asNumber,
    firstValue,
    firstString,
    extractProviderPost,
    normalizeMediaEntries,
} from './payload-helpers'
import type { AcquireSocialContent } from '../types'

function toInstagramPostPayload(payload: unknown): unknown {
    const instagram = asRecord(firstValue(payload, ['instagram']))
    const source = extractProviderPost(payload) ?? asRecord(payload) ?? {}
    const content = asRecord(source.content) ?? {}
    const instagramOwner = asRecord(instagram?.owner) ?? {}
    const sourceOwner =
        asRecord(firstValue(source, ['author', 'owner', 'user'])) ?? {}
    const caption =
        firstString(instagram, ['caption']) ??
        firstString(content, ['text', 'caption', 'description']) ??
        firstString(source, ['caption', 'text', 'description']) ??
        ''
    const contentMediaValue = firstValue(content, ['media_urls', 'mediaUrls'])
    const contentMediaEntries = Array.isArray(contentMediaValue)
        ? contentMediaValue
        : contentMediaValue != null
          ? [contentMediaValue]
          : []
    const media = Array.isArray(instagram?.media)
        ? instagram.media
        : [
              ...normalizeMediaEntries(source),
              ...contentMediaEntries.map((url) => ({ type: 'image', url })),
          ].flatMap((entry) => {
              const url = firstString(entry, [
                  'url',
                  'media_url',
                  'image_url',
                  'video_url',
                  'src',
              ])
              if (!url) {
                  return []
              }
              const type = firstString(entry, [
                  'kind',
                  'type',
                  'media_type',
              ])?.toLowerCase()
              const isVideo =
                  type === 'video' || !!firstString(entry, ['video_url'])
              const duration = isVideo
                  ? getVideoDurationSeconds(entry)
                  : undefined
              return [
                  {
                      url,
                      thumb:
                          firstString(entry, ['thumbnail_url', 'thumb']) ??
                          (isVideo ? undefined : url),
                      is_video: isVideo,
                      ...(duration != null ? { duration } : {}),
                      caption,
                  },
              ]
          })

    return {
        owner: {
            id:
                firstString(instagramOwner, ['id', 'user_id']) ??
                firstString(sourceOwner, ['id', 'user_id']),
            username:
                firstString(instagramOwner, ['username', 'handle']) ??
                firstString(instagram, ['username', 'handle']) ??
                firstString(sourceOwner, ['username', 'handle']),
            full_name:
                firstString(instagramOwner, [
                    'full_name',
                    'name',
                    'display_name',
                ]) ??
                firstString(instagram, ['full_name', 'name', 'display_name']) ??
                firstString(sourceOwner, ['full_name', 'name', 'display_name']),
            profile_picture:
                firstString(instagramOwner, [
                    'profile_picture',
                    'profile_picture_url',
                    'avatar_url',
                ]) ??
                firstString(sourceOwner, [
                    'profile_picture',
                    'profile_picture_url',
                    'avatar_url',
                ]),
        },
        media,
    }
}

function toInstagramProfilePayload(payload: unknown): unknown {
    const profile =
        asRecord(
            firstValue(payload, [
                'instagram.owner',
                'profile',
                'user',
                'author',
            ]),
        ) ??
        asRecord(payload) ??
        {}
    const avatarUrl =
        firstString(profile, [
            'profile_picture',
            'profile_picture_url',
            'profile_pic_url_hd',
            'profile_pic_url',
            'avatar_url',
            'avatar.url',
            'avatar.src',
        ]) ??
        firstString(payload, [
            'instagram.profile_pic_url_hd',
            'instagram.profile_pic_url',
            'instagram.profile_picture_url',
            'instagram.avatar_url',
        ])
    return {
        id: firstString(profile, ['id', 'user_id']),
        username: firstString(profile, ['username', 'handle']),
        full_name: firstString(profile, ['full_name', 'name', 'display_name']),
        biography: firstString(profile, ['biography', 'bio', 'description']),
        profile_pic_url_hd: avatarUrl,
        follower_count: asNumber(
            firstValue(profile, ['follower_count', 'followers']),
        ),
        following_count: asNumber(
            firstValue(profile, ['following_count', 'following']),
        ),
        is_private: firstValue(profile, ['is_private', 'private']),
        is_verified: firstValue(profile, ['is_verified', 'verified']),
        bio_links: asArray(firstValue(profile, ['bio_links', 'links'])),
    }
}

export function wrapInstagramService(params: {
    acquire: AcquireSocialContent
    legacy: InstagramServiceInterface
}): InstagramServiceInterface {
    return {
        fetchContent: async (contentUrl) =>
            toInstagramPostPayload(
                await params.acquire('instagram-post', { url: contentUrl }),
            ),
        fetchProfile: async (username) =>
            toInstagramProfilePayload(
                await params.acquire('instagram-profile', {
                    handle: username,
                }),
            ),
        fetchRemoteAsset: (sourceUrl) =>
            params.legacy.fetchRemoteAsset(sourceUrl),
    }
}
