export interface PageLocalStorageInterface {
  /** Null for a missing or unreadable value, as the asynchronous read gives. */
  getItem(key: string): unknown;
}
