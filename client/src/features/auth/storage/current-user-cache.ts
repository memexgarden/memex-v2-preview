import type { BrowserStorageArea } from '@/features/local-storage/storage/types'
import type { UserDoc } from '@app/common/features/users/types'
export type CachedCurrentUserRecord = {
    user: UserDoc
}
const CURRENT_USER_CACHE_KEY = 'memex-auth-current-user-cache-v1'
export class AuthCurrentUserCacheStorage {
    constructor(private readonly storage: BrowserStorageArea) {}
    async get(): Promise<CachedCurrentUserRecord | null> {
        const values = await this.storage.get(CURRENT_USER_CACHE_KEY)
        return (
            (values[CURRENT_USER_CACHE_KEY] as
                | CachedCurrentUserRecord
                | undefined) ?? null
        )
    }
    set(value: CachedCurrentUserRecord): Promise<void> {
        return this.storage.set({
            [CURRENT_USER_CACHE_KEY]: value,
        })
    }
    remove(): Promise<void> {
        return this.storage.remove(CURRENT_USER_CACHE_KEY)
    }
}
