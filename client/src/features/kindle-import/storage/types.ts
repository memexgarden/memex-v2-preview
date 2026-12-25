import type { Effect } from "effect";

/** What the earlier syncs of this browser left behind. */
export interface KindleHeldHighlights {
  /** The fingerprint of each highlight in Memex, by the ID of its note. */
  savedHighlights: Record<string, string>;
  /** The fingerprints of the highlights without a book of the last sync. */
  unmatchedHighlights: string[];
}

/** What the Kindle import keeps in the extension's local storage. */
export interface KindleImportStorageInterface {
  /** Whether the periodic Kindle sync alarm is on. */
  getAlarmEnabled(): Promise<boolean | null>;
  setAlarmEnabled(enabled: boolean): Promise<void>;
  /** Kept for each account. */
  getHeldHighlights(
    userId: string,
  ): Effect.Effect<KindleHeldHighlights | null, unknown>;
  setHeldHighlights(
    userId: string,
    held: KindleHeldHighlights,
  ): Effect.Effect<void, unknown>;
}
