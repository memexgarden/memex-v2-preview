function parseFaviconHostname(input: string): string | undefined {
    const trimmed = input.trim()
    if (!trimmed) {
        return undefined
    }

    try {
        const parsed = trimmed.includes('://')
            ? new URL(trimmed)
            : new URL(`https://${trimmed}`)
        // One favicon per site: `www.` never names a different site.
        const hostname = parsed.hostname
            .toLowerCase()
            .replace(/\.$/, '')
            .replace(/^www\./, '')
        return hostname.length > 0 ? hostname : undefined
    } catch {
        return undefined
    }
}

export function getFaviconAssetPathForHost(
    host: string | undefined,
): string | undefined {
    if (!host) {
        return undefined
    }

    const hostname = parseFaviconHostname(host)
    if (!hostname) {
        return undefined
    }

    const labels = hostname
        .split('.')
        .map((label) => label.replace(/[^a-z0-9-]/g, ''))
        .filter(Boolean)

    return labels.length > 0 ? `images/favicons/${labels.join('_')}` : undefined
}

export function getFaviconAssetPathForUrl(
    url: string | undefined,
): string | undefined {
    return url ? getFaviconAssetPathForHost(url) : undefined
}
