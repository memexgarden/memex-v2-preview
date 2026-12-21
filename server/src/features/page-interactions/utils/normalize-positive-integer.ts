export function normalizePositiveInteger(
    value: number | undefined,
    fallback: number,
    maximum?: number,
): number {
    if (!Number.isFinite(value) || value == null || value < 1) {
        return fallback
    }

    const normalized = Math.floor(value)
    return maximum == null ? normalized : Math.min(normalized, maximum)
}
