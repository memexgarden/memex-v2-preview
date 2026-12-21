export function extractTextFromHtml(html: string): string {
    return decodeHTML(
        html
            .replace(/<br\s*\/?>/gi, ' ')
            .replace(/<\/p>/gi, ' ')
            .replace(/<[^>]*>/g, ' '),
    )
        .replace(/\s+/g, ' ')
        .trim()
}

function decodeHtmlCodePoint(value: number): string | undefined {
    return Number.isFinite(value) &&
        value >= 0 &&
        value <= 0x10ffff &&
        (value < 0xd800 || value > 0xdfff)
        ? String.fromCodePoint(value)
        : undefined
}

/**
 * Decodes HTML entities in a string.
 * Avoids DOM APIs because mobile WebViews can enforce Trusted Types on HTML
 * parsing sinks such as innerHTML and DOMParser.
 */
export function decodeHTML(str: string): string {
    if (!str || typeof str !== 'string') {
        return ''
    }

    return str
        .replace(
            /&#(\d+);/g,
            (match: string, codePoint: string) =>
                decodeHtmlCodePoint(Number(codePoint)) ?? match,
        )
        .replace(
            /&#x([0-9a-f]+);/gi,
            (match: string, codePoint: string) =>
                decodeHtmlCodePoint(Number.parseInt(codePoint, 16)) ?? match,
        )
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&bull;/g, '•')
}
