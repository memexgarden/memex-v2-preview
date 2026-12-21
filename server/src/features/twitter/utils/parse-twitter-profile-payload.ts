import type {
    BannerMediaEntry,
    TwitterProfileBioLink,
    TwitterProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import type { AvatarMediaEntry } from '@app/common/features/page-interactions/types'

type RawRecord = Record<string, unknown>

function asRecord(value: unknown): RawRecord | null {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as RawRecord)
        : null
}

function asNonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

function getNestedRecord(source: unknown, keys: string[]): RawRecord | null {
    let current: unknown = source
    for (const key of keys) {
        const next = asRecord(current)
        if (!next) {
            return null
        }
        current = next[key]
    }
    return asRecord(current)
}

function getNestedString(source: unknown, keys: string[]): string | undefined {
    let current: unknown = source
    for (const key of keys) {
        const next = asRecord(current)
        if (!next) {
            return undefined
        }
        current = next[key]
    }
    return asNonEmptyString(current)
}

function getNestedArray(source: unknown, keys: string[]): unknown[] | null {
    let current: unknown = source
    for (const key of keys) {
        const next = asRecord(current)
        if (!next) {
            return null
        }
        current = next[key]
    }

    return Array.isArray(current) ? current : null
}

export type ParsedTwitterProfileData = Omit<
    TwitterProfileContentEntity,
    'id' | 'created_at' | 'updated_at' | 'type' | 'external_id'
>

export function parseTwitterProfilePayload(
    payload: unknown,
): ParsedTwitterProfileData {
    const profileNode = getNestedRecord(payload, [
        'result',
        'data',
        'user',
        'result',
    ])
    if (!profileNode) {
        throw new Error('Twitter profile not found')
    }

    const authorName = getNestedString(profileNode, ['core', 'name'])
    const authorHandle = getNestedString(profileNode, ['core', 'screen_name'])
    const authorId = asNonEmptyString(profileNode.rest_id)
    const description =
        getNestedString(profileNode, ['legacy', 'description']) ?? ''
    const bioLinks = (
        getNestedArray(profileNode, [
            'legacy',
            'entities',
            'description',
            'urls',
        ]) ?? []
    ).flatMap((entry): TwitterProfileBioLink[] => {
        const link = asRecord(entry)
        const shortUrl = asNonEmptyString(link?.url)
        const expandedUrl = asNonEmptyString(link?.expanded_url)

        if (!shortUrl || !expandedUrl) {
            return []
        }

        return [
            {
                short_url: shortUrl,
                expanded_url: expandedUrl,
            },
        ]
    })

    if (!authorName) {
        throw new Error('Twitter profile payload missing author name')
    }
    if (!authorHandle) {
        throw new Error('Twitter profile payload missing author handle')
    }
    if (!authorId) {
        throw new Error('Twitter profile payload missing author id')
    }

    const media: Array<AvatarMediaEntry | BannerMediaEntry> = []
    const avatarUrl = getNestedString(profileNode, ['avatar', 'image_url'])
    const bannerUrl = getNestedString(profileNode, [
        'legacy',
        'profile_banner_url',
    ])

    if (avatarUrl) {
        media.push({
            type: 'avatar',
            original_url: avatarUrl,
        })
    }

    if (bannerUrl) {
        media.push({
            type: 'banner',
            original_url: bannerUrl,
        })
    }

    return {
        author_name: authorName,
        author_handle: authorHandle,
        author_id: authorId,
        description,
        ...(bioLinks.length > 0 ? { bio_links: bioLinks } : {}),
        url: `https://x.com/${authorHandle}`,
        media,
    }
}
