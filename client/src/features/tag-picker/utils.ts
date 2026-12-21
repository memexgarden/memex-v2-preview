export interface Orderable {
    order: number
}

export interface OrderedItem {
    key: number
    id: string | number
}

export type OrderedItemChange = OrderedItem
export interface OrderedItemChanges {
    create: OrderedItemChange
    update: OrderedItemChange[]
}

// The default starting key leaves room for 1,048,576 more pushes.
export const DEFAULT_SPACE_BETWEEN = 2 ** 32
export const MAX_KEY = Number.MAX_SAFE_INTEGER
export const MIN_KEY = 0
export const DEFAULT_KEY = Math.floor(MAX_KEY / 2)

export class ItemOrderError extends Error {
    type = 'item-order' as const
}

const createKey = (key: number, id: string | number) => ({
    create: { id, key },
    update: [],
})

// Expects items to be sorted by key
export function pushOrderedItem(
    items: OrderedItem[],
    id: string | number,
    spaceBetween = DEFAULT_SPACE_BETWEEN,
    defaultKey = DEFAULT_KEY,
    maxKey = MAX_KEY,
): OrderedItemChanges {
    const lastItem = items[items.length - 1]
    const lastKey = lastItem?.key
    if (lastKey == null) {
        return createKey(defaultKey, id)
    }
    if (maxKey - lastKey < spaceBetween) {
        throw new ItemOrderError(`No space left to push ordered item`)
    }
    return createKey(lastKey + spaceBetween, id)
}

export function insertOrderedItemBeforeIndex(
    items: OrderedItem[],
    id: string | number,
    index: number,
    spaceBetween = DEFAULT_SPACE_BETWEEN,
    maxKey = MAX_KEY,
): OrderedItemChanges {
    const itemAtIndex = items[index]
    if (!itemAtIndex) {
        throw new Error(
            `Tried to insert item before non-existing index: ${index}`,
        )
    }
    if (itemAtIndex.id === id) {
        return createKey(itemAtIndex.key, id)
    }
    const itemBeforeIndex = items[index - 1]
    const keyAtIndex = itemAtIndex.key
    const keyBeforeIndex = itemBeforeIndex?.key

    let newKey: number
    if (!keyBeforeIndex) {
        // If we're inserting at the beginning, subtract `spaceBetween` if possible, else use a smaller step
        if (keyAtIndex > spaceBetween) {
            newKey = keyAtIndex - spaceBetween
        } else {
            newKey = Math.floor(keyAtIndex / 2)
        }
    } else {
        newKey = Math.floor((keyBeforeIndex + keyAtIndex) / 2)
    }
    if (
        (keyBeforeIndex !== undefined && newKey === keyBeforeIndex) ||
        newKey === keyAtIndex ||
        newKey < MIN_KEY ||
        newKey > maxKey
    ) {
        throw new ItemOrderError(
            `No space left to insert ordered item before index: ${index}`,
        )
    }
    return createKey(newKey, id)
}

export function defaultOrderableSorter<T extends Orderable>(
    a: T,
    b: T,
): number {
    return a.order - b.order
}

export function recalculateOrders<T extends Orderable>(
    _items: T[],
    spaceBetween = DEFAULT_SPACE_BETWEEN,
    middleKey = DEFAULT_KEY,
): T[] {
    const items = [..._items].sort(defaultOrderableSorter)
    const middleIdx = Math.floor(items.length / 2)
    for (let idx = 0; idx < items.length; idx++) {
        const orderOffest = (idx - middleIdx) * spaceBetween
        items[idx].order =
            idx === middleIdx ? middleKey : middleKey + orderOffest
    }
    return items
}
