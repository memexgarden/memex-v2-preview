import { Effect, Semaphore } from "effect";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import {
  DASHBOARD_BOOT_SEARCH_STORAGE_KEY,
  DASHBOARD_STATE_CACHE_STORAGE_KEY,
  getDashboardStateCacheForAccount,
  mergeDashboardStateCachePatch,
  parseDashboardBootSearchRecord,
  parseDashboardStateCache,
  type DashboardBootSearchRecord,
  type DashboardStateCachePatch,
} from "../utils/state-cache";

export class DashboardStorage {
  private static readonly stateCacheWrites = new WeakMap<
    BrowserStorageArea,
    Semaphore.Semaphore
  >();

  constructor(private readonly deps: { storageArea: BrowserStorageArea }) {}

  async getItem<T>(key: string): Promise<T | null> {
    const values = await this.deps.storageArea.get(key);
    return (values[key] as T | undefined) ?? null;
  }

  setItem<T>(key: string, value: T): Promise<void> {
    return this.deps.storageArea.set({ [key]: value });
  }

  removeItem(key: string): Promise<void> {
    return this.deps.storageArea.remove(key);
  }

  async readBootSearchRecord(): Promise<DashboardBootSearchRecord | null> {
    return parseDashboardBootSearchRecord(
      await this.getItem<unknown>(DASHBOARD_BOOT_SEARCH_STORAGE_KEY),
    );
  }

  writeBootSearchRecord(
    record: DashboardBootSearchRecord | null,
  ): Promise<void> {
    return record == null
      ? this.removeItem(DASHBOARD_BOOT_SEARCH_STORAGE_KEY)
      : this.setItem(DASHBOARD_BOOT_SEARCH_STORAGE_KEY, record);
  }

  /** Merges the patch into the stored cache. The patches run in the order of the calls. */
  writeStateCachePatch(
    patch: DashboardStateCachePatch,
    userId: string | undefined,
  ): Effect.Effect<void, unknown> {
    const { storageArea } = this.deps;
    let writes = DashboardStorage.stateCacheWrites.get(storageArea);
    if (!writes) {
      writes = Semaphore.makeUnsafe(1);
      DashboardStorage.stateCacheWrites.set(storageArea, writes);
    }
    const write = Effect.tryPromise({
      try: () => this.getItem<unknown>(DASHBOARD_STATE_CACHE_STORAGE_KEY),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap((stored) =>
        Effect.tryPromise({
          try: () =>
            this.setItem(
              DASHBOARD_STATE_CACHE_STORAGE_KEY,
              parseDashboardStateCache({
                ...mergeDashboardStateCachePatch(
                  getDashboardStateCacheForAccount(
                    parseDashboardStateCache(stored),
                    userId,
                  ),
                  patch,
                ),
                ...(userId && { userId }),
              }),
            ),
          catch: (error) => error,
        }),
      ),
    );
    return writes.withPermit(write);
  }
}
