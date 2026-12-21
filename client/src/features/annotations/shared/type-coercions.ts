/**
 * Type conversion methods that coerce incoming configuration values to an
 * expected type or format that other parts of the UI may make assumptions
 * on. This is needed for incoming configuration values that are otherwise
 * not sanitized.
 *
 * `toBoolean` can throw if `Number(value)` cannot convert the value.
 * This can happen with a JSON object whose `toString` property is not a function.
 */

export function toBoolean(value: unknown): boolean {
    if (typeof value === 'string') {
        if (value.trim().toLocaleLowerCase() === 'false') {
            // "false", "False", " false", "FALSE" all return false
            return false
        }
    }
    const numericalVal = Number(value)
    if (!isNaN(numericalVal)) {
        return Boolean(numericalVal)
    }
    // Any non-numerical or falsely string should return true, otherwise return false
    return typeof value === 'string'
}

/**
 * Returns either an integer or NaN
 */
export function toInteger(value: string): number {
    return parseInt(value)
}

/**
 * Returns either the value if it's an object or an empty object
 */
export function toObject(value: unknown): object {
    if (typeof value === 'object' && value !== null) {
        return value
    }
    // Don't attempt to fix the values, just ensure type correctness
    return {}
}

/**
 * Returns the value as a string or an empty string if the
 * value undefined, null or otherwise falsely.
 */
export function toString(value: unknown): string {
    if (value && typeof value.toString === 'function') {
        return value.toString()
    }
    return ''
}
