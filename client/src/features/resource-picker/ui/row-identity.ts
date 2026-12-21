import type { ResourcePickerRow } from './index'

/** Past this depth two values count as different, so the row renders again. */
const MAX_COMPARE_DEPTH = 8

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null) {
        return false
    }
    const prototype: unknown = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

/** A React element, found without importing React into this module. */
function isElement(
    value: unknown,
): value is { type: unknown; key: unknown; props: unknown } {
    return (
        typeof value === 'object' &&
        value !== null &&
        '$$typeof' in value &&
        'type' in value &&
        'props' in value
    )
}

/**
 * Compares arrays and plain objects, including plain entity objects, by
 * their entries. Compares React elements by type, key, and props. Other
 * values use identity, so a new inline handler makes an element different.
 */
function sameRowValue(a: unknown, b: unknown, depth: number): boolean {
    if (Object.is(a, b)) {
        return true
    }
    if (depth > MAX_COMPARE_DEPTH) {
        return false
    }
    if (Array.isArray(a) && Array.isArray(b)) {
        return (
            a.length === b.length &&
            a.every((item, index) => sameRowValue(item, b[index], depth + 1))
        )
    }
    if (isElement(a) && isElement(b)) {
        return (
            a.type === b.type &&
            a.key === b.key &&
            sameRowValue(a.props, b.props, depth + 1)
        )
    }
    if (isPlainObject(a) && isPlainObject(b)) {
        const keys = Object.keys(a)
        return (
            keys.length === Object.keys(b).length &&
            keys.every(
                (key) =>
                    Object.hasOwn(b, key) &&
                    sameRowValue(a[key], b[key], depth + 1),
            )
        )
    }
    return false
}

/**
 * Keeps the last row object handed out for each row id. A list owner builds
 * new row objects on each render; a row that describes the same thing as
 * before gets its old object back, so the compiled row keeps its output and
 * its `ResourceRow` does not render again.
 */
export class ResourcePickerRowIdentity {
    private rowsById = new Map<string, ResourcePickerRow>()

    retainRows(rows: ResourcePickerRow[]): void {
        const currentIds = new Set(rows.map((row) => row.rowId))
        for (const rowId of this.rowsById.keys()) {
            if (!currentIds.has(rowId)) {
                this.rowsById.delete(rowId)
            }
        }
    }

    keep(row: ResourcePickerRow): ResourcePickerRow {
        const previous = this.rowsById.get(row.rowId)
        if (previous != null && sameRowValue(previous, row, 0)) {
            return previous
        }
        this.rowsById.set(row.rowId, row)
        return row
    }
}
