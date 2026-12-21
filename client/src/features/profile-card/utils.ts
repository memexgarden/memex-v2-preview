import type { IconSource } from '../icons/types'
import {
    parseSocialLinkDisplayValue,
    parseWebsiteDisplayValue,
    type SocialLinkPlatform,
} from '../social/utils/social-link-display'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import { GlobeIcon, LinkIcon } from '@/features/icons'

export type ProfileCardSocialRow = {
    key: string
    icon: IconSource
    label: string
    href: string
    handle: string
    originalImage?: boolean
}

type SocialConfig = {
    key: keyof PublicUserProfile['socials']
    platform: SocialLinkPlatform
    icon: IconSource
    label: string
    buildUrl: (value: string) => string
    originalImage?: boolean
}

const SOCIAL_CONFIGS: SocialConfig[] = [
    {
        key: 'website',
        platform: 'website',
        icon: GlobeIcon,
        label: 'Website',
        buildUrl: normalizeExternalUrl,
    },
    {
        key: 'x_com',
        platform: 'x_com',
        icon: 'xLogo',
        label: 'X',
        buildUrl: (value) =>
            normalizeExternalUrl(
                `https://x.com/${parseSocialLinkDisplayValue({
                    platform: 'x_com',
                    value,
                })}`,
            ),
        originalImage: true,
    },
    {
        key: 'facebook',
        platform: 'facebook',
        icon: 'facebook',
        label: 'Facebook',
        buildUrl: (value) =>
            normalizeExternalUrl(
                `https://facebook.com/${parseSocialLinkDisplayValue({
                    platform: 'facebook',
                    value,
                })}`,
            ),
    },
    {
        key: 'reddit',
        platform: 'reddit',
        icon: 'reddit',
        label: 'Reddit',
        buildUrl: (value) =>
            normalizeExternalUrl(
                `https://reddit.com/user/${parseSocialLinkDisplayValue({
                    platform: 'reddit',
                    value,
                })}`,
            ),
        originalImage: true,
    },
    {
        key: 'tiktok',
        platform: 'tiktok',
        icon: 'tiktokLogo',
        label: 'TikTok',
        buildUrl: (value) =>
            normalizeExternalUrl(
                `https://tiktok.com/@${parseSocialLinkDisplayValue({
                    platform: 'tiktok',
                    value,
                })}`,
            ),
        originalImage: true,
    },
    {
        key: 'instagram',
        platform: 'instagram',
        icon: 'instagramLogo',
        label: 'Instagram',
        buildUrl: (value) =>
            normalizeExternalUrl(
                `https://instagram.com/${parseSocialLinkDisplayValue({
                    platform: 'instagram',
                    value,
                })}`,
            ),
        originalImage: true,
    },
    {
        key: 'youtube',
        platform: 'youtube',
        icon: 'youtubeLogo',
        label: 'YouTube',
        buildUrl: normalizeYoutubeChannelUrl,
        originalImage: true,
    },
]

export function normalizeExternalUrl(value: string): string {
    const trimmed = value.trim()
    if (!trimmed) {
        return ''
    }

    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed
    }

    return `https://${trimmed}`
}

function normalizeYoutubeChannelUrl(value: string): string {
    const trimmed = value.trim()
    if (!trimmed) return ''
    if (/^https?:\/\//i.test(trimmed)) return trimmed

    const channelHandle = trimmed.replace(/^@+/, '')
    if (channelHandle.includes('/') || channelHandle.includes('.')) {
        return normalizeExternalUrl(channelHandle)
    }

    return `https://youtube.com/@${channelHandle}`
}

export function parseProfileSocialHandle(params: {
    value: string
    platform?: SocialLinkPlatform
    fallbackPrefix?: string
}): string {
    return parseSocialLinkDisplayValue({
        platform: params.platform ?? 'website',
        value: params.value,
    })
}

export function buildProfileCardSocialRows(
    profile: PublicUserProfile,
): ProfileCardSocialRow[] {
    const rows: ProfileCardSocialRow[] = []

    for (const config of SOCIAL_CONFIGS) {
        const value = profile.socials[config.key]
        if (typeof value !== 'string' || !value.trim()) {
            continue
        }

        rows.push({
            key: config.key,
            icon: config.icon,
            label: config.label,
            href: config.buildUrl(value),
            handle: parseProfileSocialHandle({
                value,
                platform: config.platform,
            }),
            originalImage: config.originalImage,
        })
    }

    profile.socials.other.forEach((value, index) => {
        if (!value.trim()) {
            return
        }

        rows.push({
            key: `other-${index}`,
            icon: LinkIcon,
            label: 'Link',
            href: normalizeExternalUrl(value),
            handle: parseWebsiteDisplayValue(value),
        })
    })

    return rows
}
