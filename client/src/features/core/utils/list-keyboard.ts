/**
 * Arrow-key movement through a list of rows, shared by every list of
 * resource rows (tags, views, domains, named entities). The search field
 * keeps the focus; the owner's Logic keeps the highlighted row id in its
 * state and applies the move this returns.
 */
export interface ListKeyboardRow {
    rowId: string
    /** The row this one sits under, which Left moves to. */
    parentRowId?: string
    /** Whether the row is unfolded; `undefined` for a row that cannot unfold. */
    expanded?: boolean
}

export type ListKeyboardMove =
    | { type: 'highlight'; rowId: string }
    | { type: 'expand'; rowId: string }
    | { type: 'collapse'; rowId: string }

/**
 * Scrolls the highlighted row into view after the next render. A list keeps a
 * highlighted row mounted even outside its virtual window, so it is there to
 * find once the highlight renders.
 */
export function scrollHighlightedRowIntoView(
    container: Element | null | undefined,
    rowId: string,
): void {
    const view = container?.ownerDocument.defaultView
    if (container == null || view == null) {
        return
    }
    view.requestAnimationFrame(() => {
        container
            .querySelector(
                `[data-resource-picker-row-id="${view.CSS.escape(rowId)}"]`,
            )
            ?.scrollIntoView({ block: 'nearest' })
    })
}

/** The keys `getListKeyboardMove` can answer. */
export function isListKeyboardKey(key: string): boolean {
    return (
        key === 'ArrowDown' ||
        key === 'ArrowUp' ||
        key === 'ArrowRight' ||
        key === 'ArrowLeft'
    )
}

/**
 * Down and Up move the highlight and wrap at the ends. Right unfolds the
 * highlighted row or moves to the next row if it is already unfolded.
 * Right wraps to the first row at the end. Left folds the highlighted row
 * or moves to its parent. When this returns `null`, the search field
 * handles the key.
 */
export function getListKeyboardMove(
    key: string,
    rows: readonly ListKeyboardRow[],
    highlightedRowId: string | undefined,
): ListKeyboardMove | null {
    if (rows.length === 0) {
        return null
    }
    const index = rows.findIndex((row) => row.rowId === highlightedRowId)
    if (key === 'ArrowDown') {
        return {
            type: 'highlight',
            rowId: rows[(index + 1) % rows.length].rowId,
        }
    }
    if (key === 'ArrowUp') {
        const previous = index <= 0 ? rows.length - 1 : index - 1
        return { type: 'highlight', rowId: rows[previous].rowId }
    }
    const row = index === -1 ? undefined : rows[index]
    if (row == null) {
        return null
    }
    if (key === 'ArrowRight') {
        if (row.expanded === false) {
            return { type: 'expand', rowId: row.rowId }
        }
        if (row.expanded === true) {
            return {
                type: 'highlight',
                rowId: rows[(index + 1) % rows.length].rowId,
            }
        }
        return null
    }
    if (key === 'ArrowLeft') {
        if (row.expanded === true) {
            return { type: 'collapse', rowId: row.rowId }
        }
        if (row.parentRowId != null) {
            return { type: 'highlight', rowId: row.parentRowId }
        }
        return null
    }
    return null
}
