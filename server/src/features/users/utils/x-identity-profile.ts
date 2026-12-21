import type { User } from '@supabase/supabase-js'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'
import type { LinkedXIdentityProfile } from '../types'

export function normalizeText(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

export function getHighQualityXProfileImageUrl(value: unknown): string | null {
    const url = normalizeText(value)
    if (!url?.includes('/profile_images/')) {
        return url
    }

    return url.replace(
        /_(?:normal|bigger|mini)(\.[A-Za-z0-9]+)(\?.*)?$/,
        (_match, extension, query = '') => `_400x400${extension}${query}`,
    )
}

export function emptyXIdentityProfile(
    params: {
        twitterHandle?: string | null
        twitterUserId?: string | null
    } = {},
): LinkedXIdentityProfile {
    return {
        bio: null,
        displayName: null,
        twitterHandle: normalizeTwitterHandle(params.twitterHandle),
        twitterUserId: normalizeText(params.twitterUserId),
        profileImageUrl: null,
        profileBannerUrl: null,
    }
}

function firstNormalizedText(values: Array<unknown>): string | null {
    for (const value of values) {
        const normalized = normalizeText(value)
        if (normalized) {
            return normalized
        }
    }

    return null
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function buildLinkedXIdentityMetadataSources(
    identityData: Record<string, unknown>,
): Array<Record<string, unknown>> {
    const sources = [identityData]
    for (const key of [
        'user',
        'data',
        'profile',
        'raw_user_meta_data',
        'user_metadata',
    ]) {
        const nestedValue = identityData[key]
        if (isPlainRecord(nestedValue)) {
            sources.push(nestedValue)
        }
    }

    return sources
}

function firstIdentityMetadataValue(
    sources: Array<Record<string, unknown>>,
    keys: Array<string>,
): string | null {
    return firstNormalizedText(
        sources.flatMap((source) => keys.map((key) => source[key])),
    )
}

function getLinkedXIdentityProfile(
    identityData: Record<string, unknown>,
): LinkedXIdentityProfile {
    const sources = buildLinkedXIdentityMetadataSources(identityData)

    return {
        bio: firstIdentityMetadataValue(sources, [
            'description',
            'bio',
            'profile_description',
            'twitter_description',
        ]),
        displayName: firstIdentityMetadataValue(sources, [
            'name',
            'full_name',
            'display_name',
            'displayName',
        ]),
        profileImageUrl: getHighQualityXProfileImageUrl(
            firstIdentityMetadataValue(sources, [
                'profile_image_url',
                'profile_image_url_https',
                'profileImageUrl',
                'avatar_url',
                'avatarUrl',
                'picture',
                'image',
                'photo_url',
            ]),
        ),
        profileBannerUrl: firstIdentityMetadataValue(sources, [
            'profile_banner_url',
            'profileBannerUrl',
            'banner_url',
            'bannerUrl',
            'profile_banner_url_https',
        ]),
        twitterHandle: normalizeTwitterHandle(
            firstIdentityMetadataValue(sources, [
                'username',
                'user_name',
                'screen_name',
                'screenName',
                'nickname',
                'preferred_username',
                'handle',
                'twitter_handle',
                'twitterHandle',
                'twitter_username',
                'twitterUsername',
                'twitter_screen_name',
            ]),
        ),
        twitterUserId: firstIdentityMetadataValue(sources, [
            'provider_id',
            'providerId',
            'user_id',
            'userId',
            'id',
            'sub',
            'twitter_user_id',
            'twitterUserId',
        ]),
    }
}

function isUsableLinkedXIdentityProfile(
    profile: LinkedXIdentityProfile,
): boolean {
    return Boolean(
        profile.twitterHandle ||
        profile.twitterUserId ||
        profile.bio ||
        profile.displayName ||
        profile.profileImageUrl ||
        profile.profileBannerUrl,
    )
}

export function getLinkedXIdentityProfilesFromAdminUser(
    adminUser: User | null,
): Array<LinkedXIdentityProfile> {
    return (
        adminUser?.identities
            ?.filter(
                (candidate) =>
                    candidate.provider === 'x' ||
                    candidate.provider === 'twitter',
            )
            .map((identity) => {
                const identityData = isPlainRecord(identity.identity_data)
                    ? identity.identity_data
                    : {}
                return getLinkedXIdentityProfile({
                    ...identityData,
                    provider_id:
                        identityData.provider_id ?? identity.identity_id,
                })
            })
            .filter(isUsableLinkedXIdentityProfile) ?? []
    )
}

export function getLatestLinkedXIdentityProfile(
    profiles: Array<LinkedXIdentityProfile>,
): LinkedXIdentityProfile | null {
    return profiles.at(-1) ?? null
}
