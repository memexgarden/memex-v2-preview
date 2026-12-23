import type { StorageReadOptions } from "@app/common/features/core/storage/storage-read";
/** Whether the periodic Kindle sync alarm is on, kept in the extension's local storage. */
export interface KindleImportAlarmStorageInterface {
  getEnabled(read?: StorageReadOptions): Promise<boolean | null>;
  setEnabled(enabled: boolean): Promise<void>;
}
