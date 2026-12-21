export type SocialLinkPlatform =
    | 'website'
    | 'x_com'
    | 'facebook'
    | 'instagram'
    | 'reddit'
    | 'tiktok'
    | 'youtube'
    | 'memex'

export function parseSocialLinkDisplayValue(params: {
    platform: SocialLinkPlatform
    value: string
}): string {
    const trimmed = params.value.trim()
    if (!trimmed) {
        return ''
    }

    if (params.platform === 'website') {
        return parseWebsiteDisplayValue(trimmed)
    }

    return parseSocialUsername(params.platform, trimmed)
}

export function parseWebsiteDisplayValue(value: string): string {
    const trimmed = value.trim()
    if (!trimmed) {
        return ''
    }

    try {
        const url = new URL(normalizeUrlForParsing(trimmed))
        const host = stripWwwPrefix(url.hostname)
        const pathname = url.pathname.replace(/\/+$/, '')
        return `${host}${pathname === '/' ? '' : pathname}`
    } catch {
        return stripWwwPrefix(
            trimmed
                .replace(/^https?:\/\//i, '')
                .split(/[?#]/)[0]
                .replace(/\/+$/, ''),
        )
    }
}

function parseSocialUsername(
    platform: Exclude<SocialLinkPlatform, 'website'>,
    value: string,
): string {
    switch (platform) {
        case 'x_com':
            return parseUsernameFromUrlOrHandle(value, ['x.com', 'twitter.com'])
        case 'facebook':
            return parseUsernameFromUrlOrHandle(value, ['facebook.com'])
        case 'instagram':
            return parseUsernameFromUrlOrHandle(value, ['instagram.com'])
        case 'reddit':
            return parseUsernameFromUrlOrHandle(
                value,
                ['reddit.com'],
                ['user', 'u'],
            )
        case 'tiktok':
            return parseUsernameFromUrlOrHandle(value, ['tiktok.com'])
        case 'youtube':
            return parseUsernameFromUrlOrHandle(
                value,
                ['youtube.com', 'youtu.be'],
                ['c', 'channel', 'user'],
            )
        case 'memex':
            return parseUsernameFromUrlOrHandle(value, ['memex.garden'])
    }
}

function parseUsernameFromUrlOrHandle(
    value: string,
    supportedHosts: string[],
    ignoredPathPrefixes: string[] = [],
): string {
    const trimmed = value.trim()
    if (!trimmed) {
        return ''
    }

    try {
        const url = new URL(normalizeUrlForParsing(trimmed))
        const hostname = stripWwwPrefix(url.hostname).toLowerCase()
        const isSupportedHost = supportedHosts.some(
            (host) => hostname === host || hostname.endsWith(`.${host}`),
        )

        if (isSupportedHost) {
            const pathParts = url.pathname
                .split('/')
                .map((part) => part.trim())
                .filter(Boolean)
            const username = pathParts.find(
                (part) =>
                    !ignoredPathPrefixes.some(
                        (prefix) => part.toLowerCase() === prefix.toLowerCase(),
                    ),
            )
            if (username) {
                return cleanUsername(username)
            }
        }
    } catch {
        // Fall through to raw handle parsing.
    }

    return cleanUsername(trimmed)
}

function normalizeUrlForParsing(value: string): string {
    return /^https?:\/\//i.test(value) ? value : `https://${value}`
}

function stripWwwPrefix(value: string): string {
    return value.replace(/^www\./i, '')
}

function cleanUsername(value: string): string {
    let decoded = value
    try {
        decoded = decodeURIComponent(value)
    } catch (error) {
        // Keep invalid percent escapes visible in the displayed handle.
        if (!(error instanceof URIError)) throw error
    }
    return decoded
        .trim()
        .replace(/^@+/, '')
        .replace(/^u\//i, '')
        .replace(/^user\//i, '')
        .replace(/\/+$/, '')
        .split(/[/?#]/)[0]
}
