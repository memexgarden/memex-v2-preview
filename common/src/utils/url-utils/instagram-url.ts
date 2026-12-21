export type ParsedInstagramUrl =
    | {
          type: 'post'
          shortcode: string
          kind: 'post' | 'reel'
      }
    | {
          type: 'profile'
          handle: string
      }

const INSTAGRAM_RESERVED_PATHS = new Set([
    'about',
    'accounts',
    'api',
    'ar',
    'blog',
    'challenge',
    'developer',
    'direct',
    'directory',
    'explore',
    'graphql',
    'legal',
    'oauth',
    'p',
    'press',
    'privacy',
    'reel',
    'reels',
    'stories',
    'terms',
    'tv',
])

function parseInstagramUrl(url: string): URL | undefined {
    try {
        const parsed = new URL(url.trim())
        const hostname = parsed.hostname.toLowerCase()
        if (
            hostname !== 'instagram.com' &&
            !hostname.endsWith('.instagram.com')
        ) {
            return undefined
        }
        return parsed
    } catch {
        return undefined
    }
}

function normalizeInstagramHandle(
    value: string | undefined,
): string | undefined {
    const normalized = value?.trim().replace(/^@+/, '').toLowerCase()
    if (!normalized || INSTAGRAM_RESERVED_PATHS.has(normalized)) {
        return undefined
    }
    if (!/^[a-z0-9._]{1,30}$/.test(normalized)) {
        return undefined
    }
    return normalized
}

function normalizeShortcode(value: string | undefined): string | undefined {
    const normalized = value?.trim()
    if (!normalized || !/^[A-Za-z0-9_-]+$/.test(normalized)) {
        return undefined
    }
    return normalized
}

export function parseInstagramContentUrl(
    url: string,
): ParsedInstagramUrl | null {
    const parsed = parseInstagramUrl(url)
    if (!parsed) {
        return null
    }

    const parts = parsed.pathname.split('/').filter(Boolean)
    const root = parts[0]?.toLowerCase()
    if (
        (root === 'p' || root === 'reel' || root === 'reels') &&
        parts.length >= 2
    ) {
        const shortcode = normalizeShortcode(parts[1])
        if (!shortcode) {
            return null
        }
        return {
            type: 'post',
            shortcode,
            kind: root === 'reel' || root === 'reels' ? 'reel' : 'post',
        }
    }

    if (parts.length === 1) {
        const handle = normalizeInstagramHandle(parts[0])
        if (handle) {
            return {
                type: 'profile',
                handle,
            }
        }
    }

    return null
}

export function getInstagramPostShortcodeFromUrl(
    url: string,
): string | undefined {
    const parsed = parseInstagramContentUrl(url)
    return parsed?.type === 'post' ? parsed.shortcode : undefined
}

export function getInstagramProfileHandleFromUrl(
    url: string,
): string | undefined {
    const parsed = parseInstagramContentUrl(url)
    return parsed?.type === 'profile' ? parsed.handle : undefined
}

export function getInstagramKindFromUrl(
    url: string,
): 'post' | 'reel' | undefined {
    const parsed = parseInstagramContentUrl(url)
    return parsed?.type === 'post' ? parsed.kind : undefined
}
