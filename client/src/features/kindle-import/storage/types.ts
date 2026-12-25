/** Whether the periodic Kindle sync alarm is on, kept in the extension's local storage. */
export interface KindleImportAlarmStorageInterface {
  getEnabled(): Promise<boolean | null>;
  setEnabled(enabled: boolean): Promise<void>;
}

/**
 * What the last sync with highlights without a book left behind. The lists
 * hold fingerprints.
 */
export interface KindleHeldHighlights {
  /** The sync time that did not move. `savedHighlights` counts only for it. */
  lastSyncAt: string | null;
  /** Saved since `lastSyncAt`, so the next sync does not send them again. */
  savedHighlights: string[];
  /** The highlights without a book of the last message. */
  unmatchedHighlights: string[];
}

/** Kept for each account in the extension's local storage. */
export interface KindleHeldHighlightsStorageInterface {
  get(userId: string): Promise<KindleHeldHighlights | null>;
  set(userId: string, held: KindleHeldHighlights): Promise<void>;
}
