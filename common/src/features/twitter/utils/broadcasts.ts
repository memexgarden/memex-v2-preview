export function getTwitterBroadcastId(
    value: string | undefined,
): string | null {
    if (!value) {
        return null
    }
    try {
        const url = new URL(value)
        if (
            !['https:', 'http:'].includes(url.protocol) ||
            !/^(?:www\.|mobile\.|m\.)?(?:x|twitter)\.com$/i.test(url.hostname)
        ) {
            return null
        }
        return (
            /^\/i\/broadcasts\/([a-zA-Z0-9]+)\/?$/.exec(url.pathname)?.[1] ??
            null
        )
    } catch {
        return null
    }
}

export function extractTwitterBroadcastUrls(text: unknown): string[] {
    if (typeof text !== 'string') {
        return []
    }
    const ids = new Set<string>()
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'[\]()]+/gi)) {
        const id = getTwitterBroadcastId(match[0])
        if (id) {
            ids.add(id)
        }
    }
    return [...ids].map((id) => `https://x.com/i/broadcasts/${id}`)
}
