import type { LocalStorageServiceInterface } from './types'

export class TestLocalStorageService implements LocalStorageServiceInterface {
    mockData: Record<string, unknown> = {}

    async getItem<T>(key: string): Promise<T | null> {
        return (this.mockData[key] as T) ?? null
    }

    async setItem<T>(key: string, value: T): Promise<void> {
        this.mockData[key] = value
    }

    async removeItem(key: string): Promise<void> {
        delete this.mockData[key]
    }
}
