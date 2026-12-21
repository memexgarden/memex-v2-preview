import { getAttributeFromTag } from './get-attribute-from-tag'
import { resolveHtmlUrl } from './resolve-html-url'

export function extractSocialPreviewImageFromHtml(
    html: string,
    pageUrl: string,
): string | undefined {
    const metaTags = html.match(/<meta\b[^>]*>/gi) ?? []
    for (const tag of metaTags) {
        const name = (
            getAttributeFromTag(tag, 'property') ??
            getAttributeFromTag(tag, 'name') ??
            ''
        )
            .trim()
            .toLowerCase()
        if (
            name !== 'og:image' &&
            name !== 'og:image:url' &&
            name !== 'og:image:secure_url' &&
            name !== 'twitter:image' &&
            name !== 'twitter:image:src'
        ) {
            continue
        }

        const imageUrl = resolveHtmlUrl(
            getAttributeFromTag(tag, 'content'),
            pageUrl,
        )
        if (imageUrl) {
            return imageUrl
        }
    }

    return undefined
}
