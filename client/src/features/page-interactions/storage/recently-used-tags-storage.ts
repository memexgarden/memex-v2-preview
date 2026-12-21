const RECENTLY_USED_TAGS_STORAGE_KEY = 'lastUsedTags'

export interface RecentlyUsedTagsStorageInterface {
    getTagIds(): Promise<string[]>
    setTagIds(tagIds: string[]): Promise<void>
}

export class RecentlyUsedTagsStorage implements RecentlyUsedTagsStorageInterface {
    constructor(
        private readonly storage: Pick<
            chrome.storage.StorageArea,
            'get' | 'set'
        >,
    ) {}

    async getTagIds(): Promise<string[]> {
        const result = await this.storage.get(RECENTLY_USED_TAGS_STORAGE_KEY)
        const storedValue = result[RECENTLY_USED_TAGS_STORAGE_KEY]
        return Array.isArray(storedValue)
            ? storedValue.filter(
                  (tagId): tagId is string => typeof tagId === 'string',
              )
            : []
    }

    async setTagIds(tagIds: string[]): Promise<void> {
        await this.storage.set({
            [RECENTLY_USED_TAGS_STORAGE_KEY]: tagIds,
        })
    }
}
