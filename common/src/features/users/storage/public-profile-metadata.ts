import type {
    UserProfileSocialLinks,
    UserTwitterProfileMetadata,
} from '@app/common/features/users/types'
import { DEFAULT_USER_PROFILE_SOCIAL_LINKS } from '@app/common/features/users/types'
import type { Json } from '@app/common/storage/database.types'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'

export function normalizeNullableString(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

export function getPublicProfileMetadataRecord(
    value: unknown,
): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    return value as Record<string, unknown>
}

function getXComRecord(value: unknown): Record<string, unknown> {
    const xCom = getPublicProfileMetadataRecord(value).x_com
    if (!xCom || typeof xCom !== 'object' || Array.isArray(xCom)) {
        return {}
    }

    return xCom as Record<string, unknown>
}

function hasOwnProperty<T extends object, K extends PropertyKey>(
    value: T,
    property: K,
): value is T & Record<K, unknown> {
    return Object.prototype.hasOwnProperty.call(value, property)
}

export function normalizeUserPublicProfileSocialLinks(
    value: Partial<UserProfileSocialLinks> | null | undefined,
): UserProfileSocialLinks {
    return {
        website: normalizeNullableString(value?.website),
        facebook: normalizeNullableString(value?.facebook),
        reddit: normalizeNullableString(value?.reddit),
        tiktok: normalizeNullableString(value?.tiktok),
        instagram: normalizeNullableString(value?.instagram),
        substack: normalizeNullableString(value?.substack),
        youtube: normalizeNullableString(value?.youtube),
        other: Array.isArray(value?.other)
            ? value.other
                  .map((link) => normalizeNullableString(link))
                  .filter((link): link is string => link != null)
            : [],
    }
}

export function mapUserPublicProfileSocialLinks(
    value: unknown,
): UserProfileSocialLinks {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return { ...DEFAULT_USER_PROFILE_SOCIAL_LINKS }
    }

    return normalizeUserPublicProfileSocialLinks(
        value as Partial<UserProfileSocialLinks>,
    )
}

export function normalizeUserTwitterProfileMetadata(
    value: unknown,
): UserTwitterProfileMetadata {
    const metadata = getPublicProfileMetadataRecord(value)
    const xCom = metadata.x_com
    if (typeof xCom === 'string') {
        return {
            handle: normalizeTwitterHandle(xCom),
            displayName: null,
            userId: null,
            bio: null,
            profilePictureUrl: null,
            profileBannerUrl: null,
        }
    }

    const xComRecord = getXComRecord(value)
    return {
        handle: normalizeTwitterHandle(
            typeof xComRecord.handle === 'string' ? xComRecord.handle : null,
        ),
        displayName: normalizeNullableString(xComRecord.display_name),
        userId: normalizeNullableString(xComRecord.user_id),
        bio: normalizeNullableString(xComRecord.bio),
        profilePictureUrl: normalizeNullableString(
            xComRecord.profile_picture_url,
        ),
        profileBannerUrl: normalizeNullableString(
            xComRecord.profile_banner_url,
        ),
    }
}

export function getTwitterHandleFromPublicProfileMetadata(
    value: unknown,
): string | null {
    return normalizeUserTwitterProfileMetadata(value).handle
}

export function getTwitterUserIdFromPublicProfileMetadata(
    value: unknown,
): string | null {
    return normalizeUserTwitterProfileMetadata(value).userId
}

export function serializeUserPublicProfileMetadata(params: {
    socialLinks?: Partial<UserProfileSocialLinks> | null
    twitterHandle?: string | null
    twitterUserId?: string | null
    twitterProfile?: Partial<UserTwitterProfileMetadata> | null
    currentMetadata?: unknown
}): Json {
    const currentMetadata = getPublicProfileMetadataRecord(
        params.currentMetadata,
    )
    const currentTwitterProfile = normalizeUserTwitterProfileMetadata(
        params.currentMetadata,
    )
    const socialLinks =
        params.socialLinks !== undefined
            ? normalizeUserPublicProfileSocialLinks(params.socialLinks)
            : mapUserPublicProfileSocialLinks(params.currentMetadata)
    const twitterProfile = params.twitterProfile
    const handle =
        twitterProfile && hasOwnProperty(twitterProfile, 'handle')
            ? twitterProfile.handle
            : params.twitterHandle !== undefined
              ? params.twitterHandle
              : currentTwitterProfile.handle
    const userId =
        twitterProfile && hasOwnProperty(twitterProfile, 'userId')
            ? twitterProfile.userId
            : params.twitterUserId !== undefined
              ? params.twitterUserId
              : currentTwitterProfile.userId

    return {
        ...currentMetadata,
        x_com: {
            handle: normalizeTwitterHandle(handle),
            display_name:
                twitterProfile && hasOwnProperty(twitterProfile, 'displayName')
                    ? normalizeNullableString(twitterProfile.displayName)
                    : currentTwitterProfile.displayName,
            user_id: normalizeNullableString(userId),
            bio:
                twitterProfile && hasOwnProperty(twitterProfile, 'bio')
                    ? normalizeNullableString(twitterProfile.bio)
                    : currentTwitterProfile.bio,
            profile_picture_url:
                twitterProfile &&
                hasOwnProperty(twitterProfile, 'profilePictureUrl')
                    ? normalizeNullableString(twitterProfile.profilePictureUrl)
                    : currentTwitterProfile.profilePictureUrl,
            profile_banner_url:
                twitterProfile &&
                hasOwnProperty(twitterProfile, 'profileBannerUrl')
                    ? normalizeNullableString(twitterProfile.profileBannerUrl)
                    : currentTwitterProfile.profileBannerUrl,
        },
        website: socialLinks.website,
        facebook: socialLinks.facebook,
        reddit: socialLinks.reddit,
        tiktok: socialLinks.tiktok,
        instagram: socialLinks.instagram,
        substack: socialLinks.substack,
        youtube: socialLinks.youtube,
        other: socialLinks.other,
    } as Json
}
