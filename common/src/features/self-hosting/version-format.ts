export const MEMEX_VERSION_PART_COUNT_MIN = 3
export const MEMEX_VERSION_PART_COUNT_MAX = 4
const VERSION_PART_MAX = 65_535

/**
 * Returns why `value` is not a Memex version (three or four numeric parts),
 * or null when it is one.
 */
export function getMemexVersionFormatIssue(value: string): string | null {
    const parts = value.split('.')
    if (
        parts.length < MEMEX_VERSION_PART_COUNT_MIN ||
        parts.length > MEMEX_VERSION_PART_COUNT_MAX
    ) {
        return 'Version must contain three or four numeric parts'
    }

    for (const part of parts) {
        if (!/^\d+$/.test(part)) {
            return 'Version parts must be numeric'
        }

        const numericPart = Number(part)
        if (
            !Number.isSafeInteger(numericPart) ||
            numericPart > VERSION_PART_MAX
        ) {
            return `Version parts must be between 0 and ${VERSION_PART_MAX}`
        }
    }

    return null
}
