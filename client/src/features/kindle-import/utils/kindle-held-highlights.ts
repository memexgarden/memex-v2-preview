import { Effect } from "effect";
import type {
  KindleImportAnnotation,
  KindleImportSettings,
} from "@app/common/features/books/types";
import type { KindleHeldHighlights } from "../storage/types";

type FingerprintedHighlight = {
  annotation: KindleImportAnnotation;
  fingerprint: string;
};

/** A highlight that changed on Amazon gets another fingerprint. */
export function fingerprintKindleHighlights(
  annotations: KindleImportAnnotation[],
): Effect.Effect<FingerprintedHighlight[], unknown> {
  return Effect.forEach(
    annotations,
    (annotation) =>
      Effect.tryPromise({
        try: async () => {
          const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(JSON.stringify(annotation)),
          );
          return {
            annotation,
            fingerprint: btoa(String.fromCharCode(...new Uint8Array(digest))),
          };
        },
        catch: (error) => error,
      }),
    { concurrency: "unbounded" },
  );
}

/** The highlights that were saved while the sync time stayed at `lastSyncAt`. */
export function getSavedHighlights(
  held: KindleHeldHighlights | null,
  lastSyncAt: string | null,
): string[] {
  return held?.lastSyncAt === lastSyncAt ? held.savedHighlights : [];
}

export function isSameHighlightSet(first: string[], second: string[]): boolean {
  const firstSet = new Set(first);
  const secondSet = new Set(second);
  return (
    firstSet.size === secondSet.size &&
    [...firstSet].every((fingerprint) => secondSet.has(fingerprint))
  );
}

export function formatUnmatchedHighlightsMessage(count: number): string {
  return count === 1
    ? "1 Kindle highlight has no matching book and was not saved. The next sync tries it again."
    : `${count.toLocaleString()} Kindle highlights have no matching book and were not saved. The next sync tries them again.`;
}

/** The message of a sync that saved only a part of the highlights. */
export function getKindleSyncNotice(
  settings: KindleImportSettings | null | undefined,
): string | null {
  return settings?.status === "success"
    ? (settings.errorMessage ?? null)
    : null;
}
