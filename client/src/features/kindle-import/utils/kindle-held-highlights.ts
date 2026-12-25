import { Effect } from "effect";
import type {
  KindleImportAnnotation,
  KindleImportSettings,
} from "@app/common/features/books/types";
import type { KindleHeldHighlights } from "../storage/types";
import { readExistingNoteIds } from "./existing-content";
import type { KindleHighlightSave } from "./kindle-payload-save";

/** The fingerprint of each highlight. */
type KindleFingerprints = Map<KindleImportAnnotation, string>;

/**
 * A highlight that changed on Amazon gets another fingerprint. The book data
 * and the dates do not count, because they differ between two reads.
 */
export function fingerprintKindleHighlights(
  annotations: KindleImportAnnotation[],
): Effect.Effect<KindleFingerprints, unknown> {
  return Effect.forEach(
    annotations,
    (annotation) =>
      Effect.gen(function* () {
        const { text, note, color, location, page } = annotation;
        return [
          annotation,
          yield* digest([text, note, color, location, page]),
        ] as const;
      }),
    { concurrency: "unbounded" },
  ).pipe(Effect.map((entries) => new Map(entries)));
}

function digest(value: unknown): Effect.Effect<string, unknown> {
  return Effect.tryPromise({
    try: () =>
      crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify(value)),
      ),
    catch: (error) => error,
  }).pipe(
    Effect.map((bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))),
  );
}

/**
 * Chooses the highlights that Memex does not have, and the ones that changed on
 * Amazon since this browser saved them.
 */
export function selectChangedHighlights(params: {
  highlights: KindleHighlightSave[];
  fingerprints: KindleFingerprints;
  held: KindleHeldHighlights | null;
  readContent: Parameters<typeof readExistingNoteIds>[1];
}): Effect.Effect<KindleHighlightSave[], unknown> {
  const { highlights, fingerprints, held, readContent } = params;
  const saved = held?.savedHighlights ?? {};
  return readExistingNoteIds(
    highlights.filter(({ noteId }) => !saved[noteId]),
    readContent,
  ).pipe(
    Effect.map((existing) =>
      highlights.filter(({ noteId, annotation }) =>
        saved[noteId]
          ? saved[noteId] !== fingerprints.get(annotation)
          : !existing.has(noteId),
      ),
    ),
  );
}

/** A later version of a highlight replaces the earlier one, as it does in Memex. */
export function getNextHeldHighlights(params: {
  matched: KindleHighlightSave[];
  unmatched: KindleImportAnnotation[];
  fingerprints: KindleFingerprints;
  held: KindleHeldHighlights | null;
}): KindleHeldHighlights {
  const { matched, unmatched, fingerprints, held } = params;
  const getFingerprint = (annotation: KindleImportAnnotation) =>
    fingerprints.get(annotation) ?? "";
  return {
    savedHighlights: {
      ...held?.savedHighlights,
      ...Object.fromEntries(
        matched.map(({ noteId, annotation }) => [
          noteId,
          getFingerprint(annotation),
        ]),
      ),
    },
    unmatchedHighlights: unmatched.map(getFingerprint),
  };
}

export function hasNewUnmatchedSet(
  held: KindleHeldHighlights | null,
  next: KindleHeldHighlights,
): boolean {
  const before = new Set(held?.unmatchedHighlights);
  const now = new Set(next.unmatchedHighlights);
  return (
    before.size !== now.size ||
    [...now].some((fingerprint) => !before.has(fingerprint))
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
