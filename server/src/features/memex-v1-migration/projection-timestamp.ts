export function sourceTimestamp(
    value: unknown,
    fallback: string | null,
): string {
    if (typeof value === 'number' && Number.isFinite(value)) {
        const milliseconds = value > 10_000_000_000_000 ? value / 1_000 : value
        const parsed = new Date(milliseconds)
        if (!Number.isNaN(parsed.getTime())) return parsed.toISOString()
    }
    if (typeof value === 'string' && value.trim()) {
        const numeric = Number(value)
        if (Number.isFinite(numeric)) return sourceTimestamp(numeric, fallback)
        const parsed = Date.parse(value)
        if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
    }
    if (fallback) {
        const parsed = Date.parse(fallback)
        if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
    }
    throw new Error('V1 record has no valid source timestamp')
}
