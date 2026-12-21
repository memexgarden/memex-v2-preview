export function toTrimmedString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

export function joinNonEmptyParts(
    parts: Array<string | null | undefined>,
): string {
    return parts
        .map((part) => (typeof part === 'string' ? part.trim() : ''))
        .filter((part) => part.length > 0)
        .join('\n')
}

export function extractScalarFields(
    row: Record<string, unknown>,
    fields: string[],
): string {
    return joinNonEmptyParts(fields.map((field) => toTrimmedString(row[field])))
}
