export function normalizeAnnotationReferenceIds(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return []
    }

    return value.filter(
        (entry): entry is string =>
            typeof entry === 'string' && entry.trim().length > 0,
    )
}
