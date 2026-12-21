import type { Database } from '@app/common/storage/database.types'

// The database enum still holds retired values ('snapchat', 'audioRecording',
// 'rssFeed'): Postgres can't drop an enum value in place.
export type PersistedContentEntityType = Exclude<
    Database['public']['Enums']['content_entity_type'],
    'snapchat' | 'audioRecording' | 'rssFeed'
>

export const PERSISTED_CONTENT_ENTITY_TYPES = [
    'web',
    'substack',
    'pdf',
    'youtube',
    'youtubeShorts',
    'twitter',
    'substackPublication',
    'instagram',
    'instagramProfile',
    'tiktok',
    'rumble',
    'rumbleChannel',
    'facebook',
    'linkedin',
    'linkedinProfile',
    'linkedinCompany',
    'pinterest',
    'reddit',
    'chatgpt',
    'claude',
    'annotation',
    'image',
    'transcribedMedia',
    'selector',
    'chatThread',
    'twitterProfile',
    'subreddit',
    'youtubeChannel',
    'book',
    'audiobook',
] as const satisfies readonly PersistedContentEntityType[]

const PERSISTED_CONTENT_ENTITY_TYPE_SET = new Set<PersistedContentEntityType>(
    PERSISTED_CONTENT_ENTITY_TYPES,
)

export const PERSISTED_CONTENT_ENTITY_TYPES_DOC =
    PERSISTED_CONTENT_ENTITY_TYPES.join(', ')

const formatUnsupportedPersistedContentEntityType = (
    value: unknown,
): string => {
    if (typeof value === 'string') {
        const trimmed = value.trim()
        return trimmed.length > 0 ? trimmed : '""'
    }

    try {
        return JSON.stringify(value)
    } catch {
        return String(value)
    }
}

export function isPersistedContentEntityType(
    value: unknown,
): value is PersistedContentEntityType {
    return (
        typeof value === 'string' &&
        PERSISTED_CONTENT_ENTITY_TYPE_SET.has(
            value as PersistedContentEntityType,
        )
    )
}

export function parsePersistedContentEntityTypes(params: {
    values?: readonly unknown[]
    fieldName?: string
}): PersistedContentEntityType[] {
    if (params.values == null || params.values.length === 0) {
        return []
    }

    const normalized: PersistedContentEntityType[] = []
    const invalidValues: string[] = []

    for (const value of params.values) {
        const normalizedValue = typeof value === 'string' ? value.trim() : value

        if (isPersistedContentEntityType(normalizedValue)) {
            normalized.push(normalizedValue)
            continue
        }

        invalidValues.push(
            formatUnsupportedPersistedContentEntityType(normalizedValue),
        )
    }

    if (invalidValues.length > 0) {
        throw new Error(
            `Unsupported ${params.fieldName ?? 'contentTypes'} filter values: ${invalidValues.join(', ')}. Supported values: ${PERSISTED_CONTENT_ENTITY_TYPES_DOC}.`,
        )
    }

    return [...new Set(normalized)]
}

export type WebContentType =
    | 'web'
    | 'substack'
    | 'pdf'
    | 'youtube'
    | 'youtubeShorts'
    | 'youtubeChannel'
    | 'twitter'
    | 'twitterProfile'
    | 'instagramProfile'
    | 'linkedinProfile'
    | 'linkedinCompany'
    | 'substackPublication'
    | 'instagram'
    | 'tiktok'
    | 'rumble'
    | 'rumbleChannel'
    | 'facebook'
    | 'linkedin'
    | 'pinterest'
    | 'reddit'
    | 'subreddit'
    | 'book'
    | 'audiobook'
    | 'chatgpt'
    | 'claude'
