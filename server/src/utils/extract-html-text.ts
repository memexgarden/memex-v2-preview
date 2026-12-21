export async function extractHtmlText(html: string): Promise<string> {
    if (!html || typeof html !== 'string') {
        return ''
    }

    try {
        const { parseHTML } = await import('linkedom')
        const { document } = parseHTML(html)
        for (const element of document.querySelectorAll(
            'script, style, noscript, template',
        )) {
            element.remove()
        }
        return (
            document.body?.innerText ||
            document.body?.textContent ||
            document.documentElement?.textContent ||
            document.textContent ||
            ''
        ).trim()
    } catch {
        return html
            .replace(
                /<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi,
                ' ',
            )
            .replace(/<[^>]*>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
    }
}
