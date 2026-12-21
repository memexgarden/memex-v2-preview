export function normalizeSiteDomain(value: string): string {
    const input = value.trim()
    if (!input) {
        throw new Error('Domain filter must not be empty')
    }

    let url: URL
    try {
        url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`)
    } catch {
        throw new Error('Domain filter must be a valid domain')
    }

    const hostname = url.hostname
        .toLowerCase()
        .replace(/\.$/, '')
        .replace(/^www\./, '')
    if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.port ||
        url.pathname !== '/' ||
        url.search ||
        url.hash ||
        hostname.length > 253 ||
        !/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(hostname)
    ) {
        throw new Error('Domain filter must be a domain without a path')
    }

    return hostname
}

export function extractSiteDomainQuery(query: string): {
    query: string
    siteDomains: string[]
} {
    const siteDomains = new Set<string>()
    const cleanedQuery = query.replace(
        /(^|\s)(?:-?"[^"]*"|-?'[^']*'|site:(\S+))/gi,
        (match, leading: string, value: string | undefined) => {
            if (value === undefined) {
                return match
            }
            siteDomains.add(normalizeSiteDomain(value))
            return leading
        },
    )

    return {
        query: cleanedQuery.replace(/\s+/g, ' ').trim(),
        siteDomains: [...siteDomains],
    }
}
