import type { BrowserStorageArea } from '@/features/local-storage/storage/types'
import {
    DASHBOARD_BOOT_SEARCH_STORAGE_KEY,
    DASHBOARD_STATE_CACHE_STORAGE_KEY,
    mergeDashboardStateCachePatch,
    parseDashboardBootSearchRecord,
    parseDashboardStateCache,
    type DashboardBootSearchRecord,
    type DashboardStateCachePatch,
} from '../state-cache'

export class DashboardStorage {
    private static readonly stateCacheWriteQueues = new WeakMap<
        BrowserStorageArea,
        Promise<void>
    >()

    constructor(private readonly storage: BrowserStorageArea) {}

    async getItem<T>(key: string): Promise<T | null> {
        const values = await this.storage.get(key)
        return (values[key] as T | undefined) ?? null
    }

    setItem<T>(key: string, value: T): Promise<void> {
        return this.storage.set({ [key]: value })
    }

    removeItem(key: string): Promise<void> {
        return this.storage.remove(key)
    }

    async readBootSearchRecord(): Promise<DashboardBootSearchRecord | null> {
        return parseDashboardBootSearchRecord(
            await this.getItem<unknown>(DASHBOARD_BOOT_SEARCH_STORAGE_KEY),
        )
    }

    writeBootSearchRecord(
        record: DashboardBootSearchRecord | null,
    ): Promise<void> {
        return record == null
            ? this.removeItem(DASHBOARD_BOOT_SEARCH_STORAGE_KEY)
            : this.setItem(DASHBOARD_BOOT_SEARCH_STORAGE_KEY, record)
    }

    async writeStateCachePatch(patch: DashboardStateCachePatch): Promise<void> {
        const previousWrite =
            DashboardStorage.stateCacheWriteQueues.get(this.storage) ??
            Promise.resolve()
        const nextWrite = previousWrite
            .catch(() => undefined)
            .then(async () => {
                const current = parseDashboardStateCache(
                    await this.getItem<unknown>(
                        DASHBOARD_STATE_CACHE_STORAGE_KEY,
                    ),
                )
                await this.setItem(
                    DASHBOARD_STATE_CACHE_STORAGE_KEY,
                    parseDashboardStateCache(
                        mergeDashboardStateCachePatch(current, patch),
                    ),
                )
            })

        DashboardStorage.stateCacheWriteQueues.set(
            this.storage,
            nextWrite.catch(() => undefined),
        )
        await nextWrite
    }
}
