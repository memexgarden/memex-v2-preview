export function stripUtmSourceQueryParamFromUrl(url: string): string {
    const hashIndex = url.indexOf('#')
    const urlWithoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex)
    const hash = hashIndex === -1 ? '' : url.slice(hashIndex)
    const queryIndex = urlWithoutHash.indexOf('?')

    if (queryIndex === -1) {
        return url
    }

    const baseUrl = urlWithoutHash.slice(0, queryIndex)
    const query = urlWithoutHash.slice(queryIndex + 1)
    const remainingParams = query
        .split('&')
        .filter(
            (param) => param.split('=', 1)[0].toLowerCase() !== 'utm_source',
        )

    return remainingParams.length > 0
        ? `${baseUrl}?${remainingParams.join('&')}${hash}`
        : `${baseUrl}${hash}`
}
