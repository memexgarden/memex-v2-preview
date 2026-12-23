/** Whether the periodic Kindle sync alarm is on, kept in the extension's local storage. */
export interface KindleImportAlarmStorageInterface {
  getEnabled(): Promise<boolean | null>;
  setEnabled(enabled: boolean): Promise<void>;
}
