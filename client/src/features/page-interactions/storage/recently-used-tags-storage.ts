import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
const RECENTLY_USED_TAGS_STORAGE_KEY = "lastUsedTags";

export interface RecentlyUsedTagsStorageInterface {
  getTagIds(read?: StorageReadOptions): Promise<string[]>;
  setTagIds(tagIds: string[]): Promise<void>;
}

export class RecentlyUsedTagsStorage implements RecentlyUsedTagsStorageInterface {
  constructor(
    private readonly deps: {
      storage: Pick<chrome.storage.StorageArea, "get" | "set">;
    },
  ) {}

  async getTagIds(read?: StorageReadOptions): Promise<string[]> {
    const result = await readStorage(read, () =>
      this.deps.storage.get(RECENTLY_USED_TAGS_STORAGE_KEY),
    );
    const storedValue = result[RECENTLY_USED_TAGS_STORAGE_KEY];
    return Array.isArray(storedValue)
      ? storedValue.filter(
          (tagId): tagId is string => typeof tagId === "string",
        )
      : [];
  }

  async setTagIds(tagIds: string[]): Promise<void> {
    await this.deps.storage.set({
      [RECENTLY_USED_TAGS_STORAGE_KEY]: tagIds,
    });
  }
}
