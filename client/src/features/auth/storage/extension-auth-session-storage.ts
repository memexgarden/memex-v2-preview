import type { BrowserStorageArea } from '@/features/local-storage/storage/types'
import type { AuthSessionStorage } from './types'

export class ExtensionAuthSessionStorage implements AuthSessionStorage {
    constructor(private readonly getStorageArea: () => BrowserStorageArea) {}

    async getItem(key: string): Promise<string | null> {
        const result = await this.getStorageArea().get(key)
        return result[key] ?? null
    }

    setItem(key: string, value: string): Promise<void> {
        return this.getStorageArea().set({ [key]: value })
    }

    removeItem(key: string): Promise<void> {
        return this.getStorageArea().remove(key)
    }
}
