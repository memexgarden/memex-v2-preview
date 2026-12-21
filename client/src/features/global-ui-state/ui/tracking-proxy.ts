import { ExtGlobalUIState } from './base-logic'

export function createTrackingProxy<T extends object>(
    obj: T,
    onAccess: (path: string, value: unknown) => void,
    currentPath: string[] = [],
): T {
    return new Proxy(obj, {
        get(target, prop) {
            const newPath = [...currentPath]
            if (typeof prop === 'string') {
                newPath.push(prop)
                onAccess(newPath.join('.'), undefined)
            }
            const value = Reflect.get(target, prop)
            if (value && typeof value === 'object' && !Array.isArray(value)) {
                return createTrackingProxy(value, onAccess, newPath)
            }
            return value
        },
    })
}

export function createKeyAndPathTrackingProxy<T extends object>(
    obj: T,
    accessedKeys: Set<keyof ExtGlobalUIState>,
    accessedPaths: Set<string>,
    currentPath: string[] = [],
): T {
    return new Proxy(obj, {
        get(target, prop) {
            const newPath = [...currentPath]
            if (typeof prop === 'string') {
                newPath.push(prop)
                const pathString = newPath.join('.')

                // Track top-level keys for the key-based subscription system
                if (prop in target && currentPath.length === 0) {
                    accessedKeys.add(prop as keyof ExtGlobalUIState)
                }

                // Track each string property path, including parent paths.
                accessedPaths.add(pathString)
            }
            const value = Reflect.get(target, prop)
            if (value && typeof value === 'object' && !Array.isArray(value)) {
                return createKeyAndPathTrackingProxy(
                    value,
                    accessedKeys,
                    accessedPaths,
                    newPath,
                )
            }
            return value
        },
    })
}
