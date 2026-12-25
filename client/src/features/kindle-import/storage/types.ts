import type { Effect } from "effect";

/**
 * The saved versions of each highlight, by the fingerprint of its identity. A
 * list has more than one version only when highlights share an identity, such as
 * two highlights without an ID at one location.
 */
export type KindleSavedVersions = Record<string, string[]>;

/** What the last sync with highlights without a book left behind. */
export interface KindleHeldHighlights {
  /** The sync time that did not move. `savedVersions` counts only for it. */
  lastSyncAt: string | null;
  /** Saved since `lastSyncAt`, so the next sync does not send them again. */
  savedVersions: KindleSavedVersions;
  /** The fingerprints of the highlights without a book of the last message. */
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
