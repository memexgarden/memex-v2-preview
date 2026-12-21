export function normalizePublishedAt(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }

    if (typeof value !== 'string') {
        return undefined
    }

    const normalized = value.trim()
    if (!normalized.length) {
        return undefined
    }

    if (/^\d+$/.test(normalized)) {
        const numeric = Number(normalized)
        return Number.isFinite(numeric) && numeric >= 0 ? numeric : undefined
    }

    const parsed = new Date(normalized).getTime()
    return Number.isFinite(parsed) ? parsed : undefined
}
