import { decodeHTML } from './save-content-entity-shared'

import { getAttributeFromTag } from './get-attribute-from-tag'

export function extractDescriptionFromHtml(html: string): string | undefined {
    const metaTags = html.match(/<meta\b[^>]*>/gi) ?? []
    for (const tag of metaTags) {
        const name =
            getAttributeFromTag(tag, 'name') ??
            getAttributeFromTag(tag, 'property')
        if (
            name?.toLowerCase() !== 'description' &&
            name?.toLowerCase() !== 'og:description'
        ) {
            continue
        }
        const content = getAttributeFromTag(tag, 'content')
        if (!content?.trim()) {
            continue
        }
        return decodeHTML(content.trim())
    }
    return undefined
}
