import {
    extractPublishDateFromDocument,
    normalizePublishedAt,
} from './save-content-entity-shared'

export async function extractPublishedAtFromHtml(
    html: string,
    url?: string,
): Promise<number | undefined> {
    try {
        const { parseHTML } = await import('linkedom')
        const { document } = parseHTML(html)
        return normalizePublishedAt(
            extractPublishDateFromDocument(document, { url }),
        )
    } catch {
        return undefined
    }
}
