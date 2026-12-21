const normalizeLoginUiUrl = (value: string): string => {
    const url = new URL(value)
    if (
        url.hash ||
        url.username ||
        url.password ||
        (url.protocol !== 'https:' &&
            !['localhost', '127.0.0.1'].includes(url.hostname))
    ) {
        throw new Error('Invalid login UI URL')
    }
    return url.toString()
}

export function resolveLoginUiUrl(params: {
    requestedUrl: string | null
    defaultUrl: string
    allowedUrls: string[]
}): string {
    const defaultUrl = normalizeLoginUiUrl(params.defaultUrl)
    const allowedUrls = [defaultUrl, ...params.allowedUrls]
        .map(normalizeLoginUiUrl)
        .map((value) => new URL(value))
    if (!params.requestedUrl) return defaultUrl

    const requestedUrl = normalizeLoginUiUrl(params.requestedUrl)
    const requested = new URL(requestedUrl)
    if (
        !allowedUrls.some(
            (allowed) =>
                allowed.origin === requested.origin &&
                allowed.pathname === requested.pathname,
        )
    ) {
        throw new Error('Login UI redirect is not allowed')
    }
    return requestedUrl
}
