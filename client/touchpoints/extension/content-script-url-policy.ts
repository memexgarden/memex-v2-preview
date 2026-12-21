export const DEFAULT_MANIFEST_EXCLUDED_CONTENT_SCRIPT_URL_PATTERNS = [
    'https://accounts.google.com/v3/signin*',
] as const

const DEFAULT_BLOCKED_CONTENT_SCRIPT_URLS = [
    {
        protocol: 'https:',
        hostname: 'x.com',
        pathname: '/i/oauth2',
    },
    {
        protocol: 'https:',
        hostname: 'accounts.google.com',
        pathname: '/v3/signin',
    },
] as const

function matchesPathnamePrefix(pathname: string, prefix: string): boolean {
    return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export function isDefaultBlockedContentScriptUrl(url: string): boolean {
    try {
        const parsedUrl = new URL(url)

        return DEFAULT_BLOCKED_CONTENT_SCRIPT_URLS.some(
            (blockedUrl) =>
                parsedUrl.protocol === blockedUrl.protocol &&
                parsedUrl.hostname === blockedUrl.hostname &&
                matchesPathnamePrefix(parsedUrl.pathname, blockedUrl.pathname),
        )
    } catch {
        return false
    }
}
