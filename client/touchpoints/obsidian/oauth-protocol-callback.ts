export const OAUTH_PROTOCOL_ACTION = 'memex-auth'

export function buildCallbackUrlFromProtocolParams(
    params: Record<string, string>,
): string | null {
    const query = new URLSearchParams()
    let hashPayload: string | null = null

    for (const [key, value] of Object.entries(params)) {
        const normalizedKey = key.trim()
        if (normalizedKey.length === 0 || normalizedKey === 'action') {
            continue
        }

        if (normalizedKey === 'hash') {
            const normalizedHash = normalizeOAuthHashPayload(value)
            if (normalizedHash.length > 0) {
                hashPayload = normalizedHash
            }
            continue
        }

        query.set(normalizedKey, value)
    }

    const queryString = query.toString()
    if (!queryString && !hashPayload) {
        return null
    }

    return `obsidian://${OAUTH_PROTOCOL_ACTION}${queryString ? `?${queryString}` : ''}${hashPayload ? `#${hashPayload}` : ''}`
}

function normalizeOAuthHashPayload(rawHash: string): string {
    let normalized = rawHash.trim()
    if (normalized.startsWith('#')) {
        normalized = normalized.slice(1)
    }

    // Obsidian protocol handlers may pass URL-encoded hash fragments in a
    // dedicated "hash" query parameter. Decode up to twice to handle nested
    // encoding without risking an infinite loop on malformed input.
    for (let index = 0; index < 2; index += 1) {
        try {
            const decoded = decodeURIComponent(normalized)
            if (decoded === normalized) {
                break
            }
            normalized = decoded
        } catch {
            break
        }
    }

    return normalized
}
