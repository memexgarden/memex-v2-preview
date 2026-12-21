import { cleanHtmlDocument } from './save-content-entity-shared'

export async function cleanHtmlForSave(html: string): Promise<string> {
    if (!html.trim()) {
        return ''
    }

    const { parseHTML } = await import('linkedom')
    const { document } = parseHTML(html)
    return cleanHtmlDocument(document).cleanedHtml
}
