/**
 * Structural equality for cached JSON-like values (entities, reference rows,
 * job statuses). Plain objects and arrays are compared by content, dates by
 * time, anything else by identity. Lets cache writers keep the existing object
 * when a refetch returns the same data, so subscribers do not re-render.
 */
export function areCacheValuesEqual(left: unknown, right: unknown): boolean {
    if (Object.is(left, right)) {
        return true
    }
    if (
        typeof left !== 'object' ||
        typeof right !== 'object' ||
        left == null ||
        right == null
    ) {
        return false
    }
    if (Array.isArray(left) || Array.isArray(right)) {
        return (
            Array.isArray(left) &&
            Array.isArray(right) &&
            left.length === right.length &&
            left.every((value, index) =>
                areCacheValuesEqual(value, right[index]),
            )
        )
    }
    if (left instanceof Date || right instanceof Date) {
        return (
            left instanceof Date &&
            right instanceof Date &&
            left.getTime() === right.getTime()
        )
    }
    if (!isPlainObject(left) || !isPlainObject(right)) {
        return false
    }
    const leftKeys = Object.keys(left)
    if (leftKeys.length !== Object.keys(right).length) {
        return false
    }
    return leftKeys.every(
        (key) =>
            Object.prototype.hasOwnProperty.call(right, key) &&
            areCacheValuesEqual(left[key], right[key]),
    )
}

function isPlainObject(value: object): value is Record<string, unknown> {
    const prototype = Object.getPrototypeOf(value) as unknown
    return prototype === Object.prototype || prototype === null
}

/**
 * Compares a freshly built copy of a cache map with the current one. Entries
 * of `next` that equal the current entry are replaced (in place) by the
 * current object. Returns `previous` itself when no entry changed, so the
 * caller can skip the state write.
 */
export function keepUnchangedCacheEntries<T>(
    previous: Record<string, T>,
    next: Record<string, T>,
): { entries: Record<string, T>; changed: boolean } {
    let changed = Object.keys(previous).length !== Object.keys(next).length
    for (const [key, value] of Object.entries(next)) {
        if (!Object.prototype.hasOwnProperty.call(previous, key)) {
            changed = true
            continue
        }
        const previousValue = previous[key]
        if (previousValue === value) {
            continue
        }
        if (areCacheValuesEqual(previousValue, value)) {
            next[key] = previousValue
            continue
        }
        changed = true
    }
    return changed
        ? { entries: next, changed: true }
        : { entries: previous, changed: false }
}
