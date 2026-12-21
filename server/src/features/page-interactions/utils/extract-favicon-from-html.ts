import { getAttributeFromTag } from './get-attribute-from-tag'
import { resolveHtmlUrl } from './resolve-html-url'

export function extractFaviconFromHtml(
    html: string,
    pageUrl: string,
): string | undefined {
    const linkTags = html.match(/<link\b[^>]*>/gi) ?? []
    for (const tag of linkTags) {
        const rel = (getAttributeFromTag(tag, 'rel') ?? '').toLowerCase()
        if (
            !rel
                .split(/\s+/)
                .some((value) => value === 'icon' || value === 'shortcut icon')
        ) {
            continue
        }

        const faviconUrl = resolveHtmlUrl(
            getAttributeFromTag(tag, 'href'),
            pageUrl,
        )
        if (faviconUrl) {
            return faviconUrl
        }
    }

    return undefined
}
