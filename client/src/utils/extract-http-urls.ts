const HTTP_URL_PATTERN = /https?:\/\/[^\s<>"'`()[\]{}]+/gi

export function extractHttpUrls(text: string): string[] {
    const urls = new Set<string>()

    for (const match of text.matchAll(HTTP_URL_PATTERN)) {
        const candidate = match[0]?.replace(/[.,;:!?]+$/, '')
        if (!candidate) {
            continue
        }

        try {
            const url = new URL(candidate)
            if (url.protocol === 'http:' || url.protocol === 'https:') {
                urls.add(url.toString())
            }
        } catch {
            // Ignore text that only resembles a URL.
        }
    }

    return [...urls]
}
