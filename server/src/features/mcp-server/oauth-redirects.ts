const LOOPBACK_REDIRECT_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const BROWSER_ONLY_REDIRECT_PROTOCOLS = new Set([
    'about:',
    'blob:',
    'data:',
    'file:',
    'filesystem:',
    'ftp:',
    'javascript:',
    'vbscript:',
    'view-source:',
    'ws:',
    'wss:',
])

export function isAllowedRedirectUri(value: string): boolean {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        return false
    }

    if (url.protocol === 'https:') {
        return true
    }
    if (url.protocol === 'http:') {
        return LOOPBACK_REDIRECT_HOSTS.has(url.hostname)
    }
    return !BROWSER_ONLY_REDIRECT_PROTOCOLS.has(url.protocol)
}

/**
 * Matches a requested redirect_uri against registered URIs. Per RFC 8252
 * Section 7.3, http loopback redirects match regardless of ephemeral port when
 * scheme, loopback host, pathname, and query are identical.
 */
export function redirectUriMatchesRegistered(
    registeredUris: readonly string[],
    candidateUri: string,
): boolean {
    if (registeredUris.includes(candidateUri)) {
        return true
    }

    let candidate: URL
    try {
        candidate = new URL(candidateUri)
    } catch {
        return false
    }

    if (
        candidate.protocol !== 'http:' ||
        !LOOPBACK_REDIRECT_HOSTS.has(candidate.hostname)
    ) {
        return false
    }

    return registeredUris.some((registeredUri) => {
        try {
            const registered = new URL(registeredUri)
            return (
                registered.protocol === 'http:' &&
                LOOPBACK_REDIRECT_HOSTS.has(registered.hostname) &&
                registered.hostname === candidate.hostname &&
                registered.pathname === candidate.pathname &&
                registered.search === candidate.search
            )
        } catch {
            return false
        }
    })
}
