export function sanitizeTagNames(tagNames?: string[]): string[] {
    if (!tagNames?.length) {
        return []
    }

    const deduped = new Map<string, string>()
    for (const tagName of tagNames) {
        const normalized = tagName.trim()
        if (!normalized.length) {
            continue
        }
        const lookupKey = normalized.toLowerCase()
        if (!deduped.has(lookupKey)) {
            deduped.set(lookupKey, normalized)
        }
    }

    return Array.from(deduped.values())
}
