import type { SearchResultGridNavigationItem } from './logic'

export function areStringArraysEqual(left: string[], right: string[]): boolean {
    if (left.length !== right.length) {
        return false
    }

    return left.every((value, index) => value === right[index])
}

export function areGridNavigationItemsEqual(
    left: SearchResultGridNavigationItem[],
    right: SearchResultGridNavigationItem[],
): boolean {
    if (left.length !== right.length) {
        return false
    }

    return left.every((leftItem, index) => {
        const rightItem = right[index]
        return (
            rightItem != null &&
            leftItem.resultId === rightItem.resultId &&
            leftItem.navigationIndex === rightItem.navigationIndex &&
            leftItem.virtualIndex === rightItem.virtualIndex &&
            leftItem.lane === rightItem.lane &&
            leftItem.start === rightItem.start &&
            leftItem.end === rightItem.end &&
            leftItem.center === rightItem.center
        )
    })
}
