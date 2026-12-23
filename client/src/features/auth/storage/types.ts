import type { StorageReadOptions } from "@app/common/features/core/storage/storage-read";
export interface AuthSessionStorage {
  getItem(
    key: string,
    read?: StorageReadOptions,
  ): string | Promise<string | null> | null;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
}
