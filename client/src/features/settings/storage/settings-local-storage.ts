export class SettingsLocalStorage {
    constructor(
        private readonly storage: Pick<
            typeof chrome.storage.local,
            'get' | 'set'
        >,
        private readonly originLocalStorage: Storage | null,
    ) {}
    async set(key: string, value: unknown): Promise<void> {
        await this.storage.set({
            [key]: value,
        })
    }
    async get(key: string): Promise<unknown> {
        const result = await this.storage.get(key)
        return result[key] ?? null
    }
    clearLocalAuthToken(): void {
        this.originLocalStorage?.removeItem('memex-127-auth-token')
    }
}
