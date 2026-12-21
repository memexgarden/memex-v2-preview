/**
 * True when the person (or another control) has put focus somewhere on the
 * page; a delayed or automatic focus must not take it away.
 */
export function hasFocusElsewhere(): boolean {
    if (typeof document === 'undefined') return false
    const active = document.activeElement
    return active != null && active !== document.body
}
