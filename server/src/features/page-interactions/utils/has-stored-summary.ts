export function hasStoredSummary(
    summary: Record<string, unknown> | string | undefined,
): boolean {
    if (typeof summary === 'string') {
        return summary.trim().length > 0
    }
    if (!summary || typeof summary !== 'object' || Array.isArray(summary)) {
        return false
    }

    return Object.values(summary).some(
        (value) => typeof value === 'string' && value.trim().length > 0,
    )
}
