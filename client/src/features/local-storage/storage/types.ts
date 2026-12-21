export type BrowserStorageArea = Pick<
    typeof chrome.storage.local,
    'get' | 'set' | 'remove'
>

export interface LocalStorageStorageInterface {
    getItem<T>(key: string): Promise<T | null>
    setItem<T>(key: string, value: T): Promise<void>
    removeItem(key: string): Promise<void>
}
