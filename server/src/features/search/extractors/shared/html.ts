import type { HtmlChunk } from '@app/common/features/page-interactions/html-parsing'
export { extractHtmlText } from '../../../../utils/extract-html-text'

export async function extractHtmlChunks(html: string): Promise<HtmlChunk[]> {
    if (!html || typeof html !== 'string') {
        return []
    }

    const { parseHTML } = await import('linkedom')
    const { parseHtmlIntoChunks } =
        await import('@app/common/features/page-interactions/html-parsing.js')
    const { document } = parseHTML(html)
    return parseHtmlIntoChunks(document)
}

export async function extractHtmlChunkTexts(html: string): Promise<string[]> {
    return (await extractHtmlChunks(html)).map((chunk) => chunk.text)
}
