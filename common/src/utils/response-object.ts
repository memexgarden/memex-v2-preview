// Object-shaped API responses exclude arrays and other structured runtime types.
export function isResponseObject(
    value: unknown,
): value is Record<string, unknown> {
    return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        !(
            value instanceof Date ||
            value instanceof Map ||
            value instanceof Set
        ) &&
        !(
            'then' in value &&
            typeof value.then === 'function' &&
            'catch' in value &&
            typeof value.catch === 'function'
        )
    )
}
