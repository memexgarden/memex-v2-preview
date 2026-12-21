import { resolveHtmlUrl } from './resolve-html-url'

export function resolveFirstHtmlUrl(
    pageUrl: string,
    ...rawUrls: unknown[]
): string | undefined {
    for (const rawUrl of rawUrls) {
        if (typeof rawUrl !== 'string') {
            continue
        }

        const resolvedUrl = resolveHtmlUrl(rawUrl, pageUrl)
        if (resolvedUrl) {
            return resolvedUrl
        }
    }

    return undefined
}
