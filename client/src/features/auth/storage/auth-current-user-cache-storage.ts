import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type { UserDoc } from "@app/common/features/users/types";
export type CachedCurrentUserRecord = {
  user: UserDoc;
};
const CURRENT_USER_CACHE_KEY = "memex-auth-current-user-cache-v1";
export class AuthCurrentUserCacheStorage {
  constructor(private readonly deps: { storage: BrowserStorageArea }) {}
  async get(
    read?: StorageReadOptions,
  ): Promise<CachedCurrentUserRecord | null> {
    const values = await readStorage(read, () =>
      this.deps.storage.get(CURRENT_USER_CACHE_KEY),
    );
    return (
      (values[CURRENT_USER_CACHE_KEY] as CachedCurrentUserRecord | undefined) ??
      null
    );
  }
  set(value: CachedCurrentUserRecord): Promise<void> {
    return this.deps.storage.set({
      [CURRENT_USER_CACHE_KEY]: value,
    });
  }
  remove(): Promise<void> {
    return this.deps.storage.remove(CURRENT_USER_CACHE_KEY);
  }
}
