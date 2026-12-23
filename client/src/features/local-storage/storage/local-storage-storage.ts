import type { BrowserStorageArea, LocalStorageStorageInterface } from "./types";

export class LocalStorageStorage implements LocalStorageStorageInterface {
  constructor(private readonly deps: { storage: BrowserStorageArea }) {}

  async getItem<T>(key: string): Promise<T | null> {
    const value = await this.deps.storage.get(key);
    return (value[key] as T | undefined) ?? null;
  }

  async setItem<T>(key: string, value: T): Promise<void> {
    await this.deps.storage.set({ [key]: value });
  }

  async removeItem(key: string): Promise<void> {
    await this.deps.storage.remove(key);
  }
}
