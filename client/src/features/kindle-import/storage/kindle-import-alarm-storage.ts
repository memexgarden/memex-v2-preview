import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type { KindleImportAlarmStorageInterface } from "./types";

const KINDLE_ALARM_ENABLED_LOCAL_KEY = "memex-kindle-import-sync-enabled";

export class KindleImportAlarmStorage implements KindleImportAlarmStorageInterface {
  constructor(
    private readonly deps: { storage: Pick<BrowserStorageArea, "get" | "set"> },
  ) {}

  async getEnabled(read?: StorageReadOptions): Promise<boolean | null> {
    const values = await readStorage(read, () =>
      this.deps.storage.get(KINDLE_ALARM_ENABLED_LOCAL_KEY),
    );
    const value = values[KINDLE_ALARM_ENABLED_LOCAL_KEY];
    return typeof value === "boolean" ? value : null;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await this.deps.storage.set({ [KINDLE_ALARM_ENABLED_LOCAL_KEY]: enabled });
  }
}
