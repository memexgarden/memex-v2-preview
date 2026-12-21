export function normalizeTwitterHandle(
    value: string | null | undefined,
): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const normalized = value.trim().replace(/^@+/, '').toLowerCase()
    return normalized.length > 0 ? normalized : null
}
