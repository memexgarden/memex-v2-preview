export function getRuntimeIndexedDBFactory(): IDBFactory | undefined {
    if (typeof globalThis.indexedDB !== 'undefined') {
        return globalThis.indexedDB
    }

    try {
        return (globalThis as { self?: { indexedDB?: IDBFactory } }).self
            ?.indexedDB
    } catch {
        return undefined
    }
}
