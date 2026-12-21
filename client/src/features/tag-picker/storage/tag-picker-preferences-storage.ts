import type { BrowserStorageArea } from '@/features/local-storage/storage/types'

const TAG_PICKER_LIST_MODE_STORAGE_KEY = 'memex:tag-picker:list-mode'
const TAG_PICKER_RECENT_TAG_IDS_STORAGE_KEY = 'memex:tag-picker:recent-tag-ids'

export class TagPickerPreferencesStorage {
    constructor(private readonly storage: BrowserStorageArea) {}

    readListMode(): Promise<unknown> {
        return this.storage
            .get(TAG_PICKER_LIST_MODE_STORAGE_KEY)
            .then((values) => values[TAG_PICKER_LIST_MODE_STORAGE_KEY] ?? null)
    }

    writeListMode(listMode: 'lastUsed' | 'favourites'): Promise<void> {
        return this.storage.set({
            [TAG_PICKER_LIST_MODE_STORAGE_KEY]: listMode,
        })
    }

    readRecentTagIds(): Promise<unknown> {
        return this.storage
            .get(TAG_PICKER_RECENT_TAG_IDS_STORAGE_KEY)
            .then(
                (values) =>
                    values[TAG_PICKER_RECENT_TAG_IDS_STORAGE_KEY] ?? null,
            )
    }

    writeRecentTagIds(tagIds: string[]): Promise<void> {
        return this.storage.set({
            [TAG_PICKER_RECENT_TAG_IDS_STORAGE_KEY]: tagIds,
        })
    }
}
