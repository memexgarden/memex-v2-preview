import { SocialContentProviderError } from './provider-config'

type UnknownRecord = Record<string, unknown>

export function asRecord(value: unknown): UnknownRecord | null {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as UnknownRecord)
        : null
}

export function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : []
}

export function asString(value: unknown): string | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value)
    }
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

export function asNumber(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : undefined
    }
    return undefined
}

export function asCompactNumber(value: unknown): number | undefined {
    const numericValue = asNumber(value)
    if (numericValue != null) return numericValue
    if (typeof value !== 'string') return undefined

    const match = value
        .trim()
        .replace(/,/g, '')
        .match(/^(\d+(?:\.\d+)?)\s*([kmbt])?(?:\s+subscribers?)?$/i)
    if (!match) return undefined

    const multiplier =
        match[2]?.toLowerCase() === 'k'
            ? 1_000
            : match[2]?.toLowerCase() === 'm'
              ? 1_000_000
              : match[2]?.toLowerCase() === 'b'
                ? 1_000_000_000
                : match[2]?.toLowerCase() === 't'
                  ? 1_000_000_000_000
                  : 1
    const parsed = Number(match[1]) * multiplier
    return Number.isFinite(parsed) ? Math.round(parsed) : undefined
}

export function normalizeProviderUrl(
    value: string | undefined,
): string | undefined {
    return value?.startsWith('//') ? `https:${value}` : value
}

function atPath(value: unknown, path: string): unknown {
    let current = value
    for (const part of path.split('.')) {
        const record = asRecord(current)
        if (!record) {
            return undefined
        }
        current = record[part]
    }
    return current
}

export function firstValue(value: unknown, paths: string[]): unknown {
    for (const path of paths) {
        const candidate = atPath(value, path)
        if (candidate != null) {
            return candidate
        }
    }
    return undefined
}

export function firstString(
    value: unknown,
    paths: string[],
): string | undefined {
    for (const path of paths) {
        const candidate = asString(atPath(value, path))
        if (candidate) {
            return candidate
        }
    }
    return undefined
}

export function extractProviderPost(value: unknown): UnknownRecord | null {
    const direct = asRecord(firstValue(value, ['post', 'video', 'item']))
    if (direct) return direct
    const firstItem = asRecord(asArray(firstValue(value, ['items', 'data']))[0])
    return (
        asRecord(firstValue(firstItem, ['post', 'video'])) ??
        firstItem ??
        asRecord(value)
    )
}

export function youtubeVideoIdFromUrl(
    value: string | undefined,
): string | undefined {
    if (!value) return undefined
    try {
        const url = new URL(value)
        return (
            url.searchParams.get('v') ??
            (url.hostname.endsWith('youtu.be')
                ? url.pathname.split('/').filter(Boolean)[0]
                : undefined)
        )
    } catch {
        return undefined
    }
}

export function nextProviderCursor(payload: unknown): string | undefined {
    return firstString(payload, [
        'continuationToken',
        'continuation_token',
        'next_cursor',
        'paging.next_cursor',
        'paging.next',
        'paging.token',
        'youtube.continuation',
        'pagination.cursor',
        'paging.cursor',
        'cursor',
        'after',
    ])
}

export function getVideoDurationSeconds(
    entry: Record<string, unknown>,
): number | undefined {
    const duration = asNumber(
        firstValue(entry, ['duration', 'duration_seconds', 'durationSeconds']),
    )
    if (duration != null && duration >= 0) {
        return duration
    }

    const durationMs = asNumber(
        firstValue(entry, ['duration_ms', 'durationMillis', 'duration_millis']),
    )
    return durationMs != null && durationMs >= 0 ? durationMs / 1000 : undefined
}

export function normalizeMediaEntries(payload: unknown): UnknownRecord[] {
    const mediaRecord = asRecord(firstValue(payload, ['media']))
    const candidates = [
        ...asArray(firstValue(payload, ['media', 'attachments.media'])),
        ...asArray(mediaRecord?.images).map((entry) => ({
            type: 'image',
            ...(typeof entry === 'string' ? { url: entry } : asRecord(entry)),
        })),
        ...asArray(mediaRecord?.videos).map((entry) => ({
            type: 'video',
            ...(typeof entry === 'string' ? { url: entry } : asRecord(entry)),
        })),
        ...asArray(firstValue(payload, ['images'])).map((url) => ({
            type: 'image',
            url,
        })),
        ...asArray(firstValue(payload, ['videos'])).map((url) => ({
            type: 'video',
            url,
        })),
    ]
    return candidates
        .map((entry) =>
            typeof entry === 'string' ? { url: entry } : asRecord(entry),
        )
        .filter((entry): entry is UnknownRecord => entry != null)
}

export function normalizeEpochSeconds(value: unknown): number | undefined {
    const numeric = asNumber(value)
    if (numeric != null) {
        return numeric > 1_000_000_000_000 ? numeric / 1000 : numeric
    }
    const text = asString(value)
    if (!text) return undefined
    const parsed = Date.parse(text)
    return Number.isFinite(parsed) ? parsed / 1000 : undefined
}

function decodeBasicHtmlEntities(value: string): string {
    return value
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
}

export function normalizeJsonPayload<T>(payload: unknown): T {
    const direct = firstValue(payload, ['json', 'data.json', 'content.json'])
    if (direct != null && typeof direct !== 'string') return direct as T
    const source =
        asString(direct) ??
        firstString(payload, [
            'raw',
            'body',
            'html',
            'content.html',
            'content',
            'markdown',
        ])
    if (!source) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response is missing scraped JSON',
        })
    }
    const preformatted = source.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i)?.[1]
    try {
        return JSON.parse(decodeBasicHtmlEntities(preformatted ?? source)) as T
    } catch (error) {
        throw new SocialContentProviderError({
            code: 'invalid_response',
            message: 'Provider response did not contain valid scraped JSON',
            cause: error,
        })
    }
}

export function youtubeUrl(videoId: string): string {
    return `https://youtu.be/${encodeURIComponent(videoId)}`
}

export function xPostUrl(tweetId: string): string {
    return `https://x.com/i/status/${encodeURIComponent(tweetId)}`
}

export function tiktokUrl(videoId: string): string {
    return `https://www.tiktok.com/@_/video/${encodeURIComponent(videoId)}`
}
