import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type { AuthSessionStorage } from "./types";

export class ExtensionAuthSessionStorage implements AuthSessionStorage {
  constructor(
    private readonly deps: { getStorageArea: () => BrowserStorageArea },
  ) {}

  async getItem(
    key: string,
    read?: StorageReadOptions,
  ): Promise<string | null> {
    const result = await readStorage(read, () =>
      this.deps.getStorageArea().get(key),
    );
    return result[key] ?? null;
  }

  setItem(key: string, value: string): Promise<void> {
    return this.deps.getStorageArea().set({ [key]: value });
  }

  removeItem(key: string): Promise<void> {
    return this.deps.getStorageArea().remove(key);
  }
}
