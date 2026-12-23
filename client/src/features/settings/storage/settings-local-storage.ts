import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
export class SettingsLocalStorage {
  constructor(
    private readonly deps: {
      storage: Pick<typeof chrome.storage.local, "get" | "set">;
      originLocalStorage: Storage | null;
    },
  ) {}
  async set(key: string, value: unknown): Promise<void> {
    await this.deps.storage.set({
      [key]: value,
    });
  }
  async get(key: string, read?: StorageReadOptions): Promise<unknown> {
    const result = await readStorage(read, () => this.deps.storage.get(key));
    return result[key] ?? null;
  }
  clearLocalAuthToken(): void {
    this.deps.originLocalStorage?.removeItem("memex-127-auth-token");
  }
}
