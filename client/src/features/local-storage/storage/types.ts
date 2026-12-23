import type { StorageReadOptions } from "@app/common/features/core/storage/storage-read";
export type BrowserStorageArea = Pick<
  typeof chrome.storage.local,
  "get" | "set" | "remove"
>;

export interface LocalStorageStorageInterface {
  getItem<T>(key: string, read?: StorageReadOptions): Promise<T | null>;
  setItem<T>(key: string, value: T): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** The prefix of each key that the web app's storage area keeps in the page's localStorage. */
export const WEB_STORAGE_AREA_KEY_PREFIX = "memex-ext-";
