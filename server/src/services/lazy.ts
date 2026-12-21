type SyncFactory<T> = () => T
type AsyncFactory<T> = () => Promise<T>

export function memoizeSyncFactory<T>(factory: SyncFactory<T>): SyncFactory<T> {
    let value: T | undefined

    return () => {
        if (value === undefined) {
            value = factory()
        }
        return value
    }
}

export function memoizeAsyncFactory<T>(
    factory: AsyncFactory<T>,
): AsyncFactory<T> {
    let promise: Promise<T> | null = null

    return async () => {
        if (!promise) {
            promise = factory()
        }
        return promise
    }
}
