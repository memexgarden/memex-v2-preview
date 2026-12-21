import { decodeHTML } from './save-content-entity-shared'

export function resolveHtmlUrl(
    rawUrl: string | undefined,
    pageUrl: string,
): string | undefined {
    const normalizedRawUrl = rawUrl?.trim()
    if (!normalizedRawUrl) {
        return undefined
    }

    try {
        const resolvedUrl = new URL(decodeHTML(normalizedRawUrl), pageUrl)
        if (
            resolvedUrl.protocol !== 'http:' &&
            resolvedUrl.protocol !== 'https:'
        ) {
            return undefined
        }

        return resolvedUrl.toString()
    } catch {
        return undefined
    }
}
