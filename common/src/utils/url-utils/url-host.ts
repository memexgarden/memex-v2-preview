/**
 * Parses a URL for a host check. A URL without a scheme (`x.com/a`,
 * `www.youtube.com/watch?v=…`) is read as https, as `normalizeUrl` reads it.
 * A relative path (`/a`, `./a`) has no host and gives null.
 */
export function parseUrlWithDefaultHttps(url: string): URL | null {
    const trimmed = url.trim()
    if (!trimmed || /^\.*\/(?!\/)/.test(trimmed)) {
        return null
    }
    try {
        return new URL(
            /^(?:\w+:)?\/\//.test(trimmed)
                ? trimmed.replace(/^\/\//, 'https://')
                : `https://${trimmed}`,
        )
    } catch {
        return null
    }
}

/** True when `hostname` is `domain` itself or one of its subdomains. */
export function isHostOnDomain(hostname: string, domain: string): boolean {
    const host = hostname.toLowerCase().replace(/\.$/, '')
    return host === domain || host.endsWith(`.${domain}`)
}

/**
 * True when the URL's own host is one of `domains` or a subdomain of one.
 * Paths and queries that mention a domain do not count.
 */
export function isUrlOnDomain(
    url: string,
    domains: readonly string[],
): boolean {
    const parsed = parseUrlWithDefaultHttps(url)
    return (
        parsed != null &&
        domains.some((domain) => isHostOnDomain(parsed.hostname, domain))
    )
}
