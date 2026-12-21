const AMAZON_IMAGE_HOST_SUFFIXES = ['media-amazon.com', 'ssl-images-amazon.com']

function isAmazonImageHost(hostname: string): boolean {
    const normalizedHostname = hostname.toLowerCase()
    return AMAZON_IMAGE_HOST_SUFFIXES.some(
        (suffix) =>
            normalizedHostname === suffix ||
            normalizedHostname.endsWith(`.${suffix}`),
    )
}

export function isAmazonKindleCoverUrl(
    value: string | null | undefined,
): boolean {
    const trimmedValue = value?.trim()
    if (!trimmedValue) {
        return false
    }

    const protocolNormalizedValue = trimmedValue.startsWith('//')
        ? `https:${trimmedValue}`
        : trimmedValue

    try {
        const url = new URL(protocolNormalizedValue)
        return (
            isAmazonImageHost(url.hostname) && url.pathname.includes('/images/')
        )
    } catch {
        return false
    }
}

export function normalizeKindleCoverUrl(
    value: string | null | undefined,
): string | undefined {
    const trimmedValue = value?.trim()
    if (!trimmedValue) {
        return undefined
    }

    const protocolNormalizedValue = trimmedValue.startsWith('//')
        ? `https:${trimmedValue}`
        : trimmedValue

    let url: URL
    try {
        url = new URL(protocolNormalizedValue)
    } catch {
        return protocolNormalizedValue
    }

    if (
        !isAmazonImageHost(url.hostname) ||
        !url.pathname.includes('/images/')
    ) {
        return protocolNormalizedValue
    }

    const normalizedPathname = url.pathname.replace(
        /\._[^/]*_?(\.[a-z0-9]+)$/i,
        '$1',
    )
    if (normalizedPathname === url.pathname) {
        return protocolNormalizedValue
    }

    url.pathname = normalizedPathname
    url.search = ''
    url.hash = ''
    return url.toString()
}
