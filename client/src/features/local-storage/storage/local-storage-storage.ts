import type { BrowserStorageArea, LocalStorageStorageInterface } from './types'

export class LocalStorageStorage implements LocalStorageStorageInterface {
    constructor(private readonly storage: BrowserStorageArea) {}

    async getItem<T>(key: string): Promise<T | null> {
        const value = await this.storage.get(key)
        return (value[key] as T | undefined) ?? null
    }

    async setItem<T>(key: string, value: T): Promise<void> {
        await this.storage.set({ [key]: value })
    }

    async removeItem(key: string): Promise<void> {
        await this.storage.remove(key)
    }
}
