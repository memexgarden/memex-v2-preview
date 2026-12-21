import type { BrowserStorageArea } from '@/features/local-storage/storage/types'

export const DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY =
    'dashboard-search-view-mode'
export const SEARCH_GRID_MAX_COLUMN_COUNT_STORAGE_KEY =
    'search-grid-max-column-count'
export const SEARCH_SELECTION_STORAGE_KEY = 'selected-search-content-ids'
export const MOBILE_PENDING_SHARE_STORAGE_KEY = 'memex-mobile-pending-share-url'

export interface BrowserLocalStorageInterface {
    getItem(key: string): string | null
    removeItem(key: string): void
}

export interface SearchStorageInterface {
    getGridMaxColumnCount(): Promise<unknown>
    setGridMaxColumnCount(columnCount: number): Promise<void>
    getSelectedContentIds(): Promise<unknown>
    setSelectedContentIds(contentIds: string[]): Promise<void>
    getPendingMobileSharePayload(): string | null
    removePendingMobileSharePayload(): void
}

export class SearchStorage implements SearchStorageInterface {
    constructor(
        private readonly storage: BrowserStorageArea,
        private readonly browserLocalStorage: BrowserLocalStorageInterface | null,
    ) {}

    getGridMaxColumnCount(): Promise<unknown> {
        return this.storage
            .get(SEARCH_GRID_MAX_COLUMN_COUNT_STORAGE_KEY)
            .then(
                (values) =>
                    values[SEARCH_GRID_MAX_COLUMN_COUNT_STORAGE_KEY] ?? null,
            )
    }

    setGridMaxColumnCount(columnCount: number): Promise<void> {
        return this.storage.set({
            [SEARCH_GRID_MAX_COLUMN_COUNT_STORAGE_KEY]: columnCount,
        })
    }

    getSelectedContentIds(): Promise<unknown> {
        return this.storage
            .get(SEARCH_SELECTION_STORAGE_KEY)
            .then((values) => values[SEARCH_SELECTION_STORAGE_KEY] ?? null)
    }

    setSelectedContentIds(contentIds: string[]): Promise<void> {
        return this.storage.set({ [SEARCH_SELECTION_STORAGE_KEY]: contentIds })
    }

    getPendingMobileSharePayload(): string | null {
        return (
            this.browserLocalStorage?.getItem(
                MOBILE_PENDING_SHARE_STORAGE_KEY,
            ) ?? null
        )
    }

    removePendingMobileSharePayload(): void {
        this.browserLocalStorage?.removeItem(MOBILE_PENDING_SHARE_STORAGE_KEY)
    }
}
