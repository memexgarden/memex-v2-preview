export const SPECIAL_FOLDER_IDS = new Set(['twitter'])

export const SPECIAL_TAG_TYPES = [
    'like',
    'retweet',
    'bookmark',
    'post',
    'following',
    'follower',
] as const
export type SpecialTagType = (typeof SPECIAL_TAG_TYPES)[number]
export const TIKTOK_SAVE_TYPES = ['like', 'bookmark'] as const
export type TikTokSaveType = (typeof TIKTOK_SAVE_TYPES)[number]
export const FACEBOOK_REEL_SAVE_TYPES = ['like', 'bookmark'] as const
export type FacebookReelSaveType = (typeof FACEBOOK_REEL_SAVE_TYPES)[number]
export const YOUTUBE_SHORTS_SAVE_TYPES = ['like', 'bookmark'] as const
export type YoutubeShortsSaveType = (typeof YOUTUBE_SHORTS_SAVE_TYPES)[number]
export const INSTAGRAM_SAVE_TYPES = ['like', 'repost', 'share', 'save'] as const
export type InstagramSaveType = (typeof INSTAGRAM_SAVE_TYPES)[number]
export const X_BOOKMARK_FOLDER_TAG_TYPE = 'XBookmarkFolder'
export const TAG_TYPES = [X_BOOKMARK_FOLDER_TAG_TYPE] as const
export type TagType = (typeof TAG_TYPES)[number]

export const SPECIAL_TAG_TYPE_TO_NAME: Record<SpecialTagType, string> = {
    like: 'Like',
    retweet: 'Retweet',
    bookmark: 'Bookmark',
    post: 'Post',
    following: 'Following',
    follower: 'Follower',
}

export type TwitterSaveType = SpecialTagType

export const isSpecialTagType = (value: unknown): value is SpecialTagType =>
    typeof value === 'string' &&
    (SPECIAL_TAG_TYPES as readonly string[]).includes(value)

export const isInstagramSaveType = (
    value: unknown,
): value is InstagramSaveType =>
    typeof value === 'string' &&
    (INSTAGRAM_SAVE_TYPES as readonly string[]).includes(value)

export const isTikTokSaveType = (value: unknown): value is TikTokSaveType =>
    typeof value === 'string' &&
    (TIKTOK_SAVE_TYPES as readonly string[]).includes(value)

export const isFacebookReelSaveType = (
    value: unknown,
): value is FacebookReelSaveType =>
    typeof value === 'string' &&
    (FACEBOOK_REEL_SAVE_TYPES as readonly string[]).includes(value)

export const isYoutubeShortsSaveType = (
    value: unknown,
): value is YoutubeShortsSaveType =>
    typeof value === 'string' &&
    (YOUTUBE_SHORTS_SAVE_TYPES as readonly string[]).includes(value)

export const isTagType = (value: unknown): value is TagType =>
    typeof value === 'string' &&
    (TAG_TYPES as readonly string[]).includes(value)

export const getSpecialTagTypeFromTag = (
    tag:
        | {
              id?: string | null
              name?: string | null
              special_type?: string | null
          }
        | null
        | undefined,
): SpecialTagType | undefined => {
    if (!tag) {
        return undefined
    }
    if (isSpecialTagType(tag.special_type)) {
        return tag.special_type
    }
    return undefined
}

export const getTagTypeFromTag = (
    tag:
        | {
              tag_type?: string | null
          }
        | null
        | undefined,
): TagType | undefined => {
    if (!tag) {
        return undefined
    }
    if (isTagType(tag.tag_type)) {
        return tag.tag_type
    }
    return undefined
}

export const SPECIAL_FOLDER_UUIDS = {
    twitter: 'a1b2c3d4-e5f6-4a7b-8000-111100000001',
}
