export function stripNullBytes<T>(value: T): T {
    if (typeof value === 'string') {
        return value.split(String.fromCharCode(0)).join('') as T
    }

    if (Array.isArray(value)) {
        return value.map((item) => stripNullBytes(item)) as T
    }

    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([key, nestedValue]) => [
                key,
                stripNullBytes(nestedValue),
            ]),
        ) as T
    }

    return value
}
