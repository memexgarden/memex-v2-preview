const SUBSTACK_RESERVED_SUBDOMAINS = new Set([
    'api',
    'app',
    'cdn',
    'on',
    'read',
    'status',
    'support',
    'www',
])

export function parseHttpUrl(value: string | null | undefined): URL | null {
    const trimmed = value?.trim()
    if (!trimmed) {
        return null
    }

    try {
        const parsed = new URL(trimmed)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return null
        }
        return parsed
    } catch {
        return null
    }
}

export function isSubstackPublicationHost(hostname: string): boolean {
    const normalizedHostname = hostname.trim().toLowerCase()
    if (!normalizedHostname.endsWith('.substack.com')) {
        return false
    }

    const subdomain = normalizedHostname.slice(0, -'.substack.com'.length)
    return subdomain.length > 0 && !SUBSTACK_RESERVED_SUBDOMAINS.has(subdomain)
}

export function isSubstackPostPath(pathname: string): boolean {
    const [, firstPart, secondPart] = pathname.split('/')
    return (
        firstPart?.toLowerCase() === 'p' &&
        typeof secondPart === 'string' &&
        secondPart.trim().length > 0
    )
}

export function isSubstackPublicationPostUrl(url: string): boolean {
    const parsedUrl = parseHttpUrl(url)
    return (
        parsedUrl != null &&
        isSubstackPublicationHost(parsedUrl.hostname) &&
        isSubstackPostPath(parsedUrl.pathname)
    )
}
