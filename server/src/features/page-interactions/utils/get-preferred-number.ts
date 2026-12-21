export function getPreferredNumber(
    ...values: Array<unknown>
): number | undefined {
    for (const value of values) {
        if (typeof value === 'number' && Number.isFinite(value)) {
            return value
        }
    }

    return undefined
}
