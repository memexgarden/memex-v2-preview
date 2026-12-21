import { decodeHTML } from './save-content-entity-shared'

import { getAttributeFromTag } from './get-attribute-from-tag'

function normalizeTitle(value: string | null | undefined): string | undefined {
    const title = decodeHTML(value?.replace(/\s+/g, ' ').trim() ?? '')
    return title.length > 0 ? title : undefined
}

export function extractTitleFromHtml(html: string): string | undefined {
    const metaTags = html.match(/<meta\b[^>]*>/gi) ?? []
    for (const tag of metaTags) {
        const name = (
            getAttributeFromTag(tag, 'property') ??
            getAttributeFromTag(tag, 'name') ??
            ''
        )
            .trim()
            .toLowerCase()
        if (name !== 'og:title' && name !== 'twitter:title') {
            continue
        }

        const title = normalizeTitle(getAttributeFromTag(tag, 'content'))
        if (title) {
            return title
        }
    }

    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    return normalizeTitle(titleMatch?.[1])
}
