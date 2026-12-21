export function cleanObject<T extends object>(obj: T): T {
    if (obj === null || typeof obj !== 'object') {
        return obj
    }

    if (Array.isArray(obj)) {
        return (obj as unknown[]).map((item) =>
            item !== null && typeof item === 'object'
                ? cleanObject(item)
                : item,
        ) as T
    }

    const prototype = Object.getPrototypeOf(obj)
    if (prototype !== Object.prototype && prototype !== null) {
        return obj
    }

    const cleaned = { ...obj } as T
    for (const key in cleaned) {
        if (cleaned[key] === undefined) {
            delete cleaned[key]
        } else if (cleaned[key] !== null && typeof cleaned[key] === 'object') {
            cleaned[key] = cleanObject(cleaned[key])
        }
    }
    return cleaned
}
