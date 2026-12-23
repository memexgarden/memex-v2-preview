import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";

const TAG_PICKER_LIST_MODE_STORAGE_KEY = "memex:tag-picker:list-mode";
const TAG_PICKER_RECENT_TAG_IDS_STORAGE_KEY = "memex:tag-picker:recent-tag-ids";

export class TagPickerPreferencesStorage {
  constructor(private readonly deps: { storage: BrowserStorageArea }) {}

  readListMode(read?: StorageReadOptions): Promise<unknown> {
    return readStorage(read, () =>
      this.deps.storage.get(TAG_PICKER_LIST_MODE_STORAGE_KEY),
    ).then((values) => values[TAG_PICKER_LIST_MODE_STORAGE_KEY] ?? null);
  }

  writeListMode(listMode: "lastUsed" | "favourites"): Promise<void> {
    return this.deps.storage.set({
      [TAG_PICKER_LIST_MODE_STORAGE_KEY]: listMode,
    });
  }

  readRecentTagIds(read?: StorageReadOptions): Promise<unknown> {
    return readStorage(read, () =>
      this.deps.storage.get(TAG_PICKER_RECENT_TAG_IDS_STORAGE_KEY),
    ).then((values) => values[TAG_PICKER_RECENT_TAG_IDS_STORAGE_KEY] ?? null);
  }

  writeRecentTagIds(tagIds: string[]): Promise<void> {
    return this.deps.storage.set({
      [TAG_PICKER_RECENT_TAG_IDS_STORAGE_KEY]: tagIds,
    });
  }
}
