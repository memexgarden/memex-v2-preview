export function splitArray<T, U extends T>(
    array: T[],
    filter: (item: T) => item is U,
): [U[], Exclude<T, U>[]]
export function splitArray<T>(
    array: T[],
    filter: (item: T) => boolean,
): [T[], T[]]
export function splitArray<T>(
    array: T[],
    filter: (item: T) => boolean,
): [T[], T[]] {
    const arr1: T[] = []
    const arr2: T[] = []
    for (const item of array) {
        if (filter(item)) {
            arr1.push(item)
        } else {
            arr2.push(item)
        }
    }
    return [arr1, arr2]
}
