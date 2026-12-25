import { Effect } from "effect";
import type {
  KindleImportAnnotation,
  KindleImportSettings,
} from "@app/common/features/books/types";
import type {
  KindleHeldHighlights,
  KindleSavedVersions,
} from "../storage/types";
import { buildAnnotationDeterministicIdInput } from "./kindle-annotation-helpers";

type FingerprintedHighlight = {
  annotation: KindleImportAnnotation;
  /** The same for each version of a highlight. */
  identity: string;
  /** Another one when the highlight changed on Amazon. */
  fingerprint: string;
};

export function fingerprintKindleHighlights(
  annotations: KindleImportAnnotation[],
): Effect.Effect<FingerprintedHighlight[], unknown> {
  return Effect.forEach(
    annotations,
    (annotation) =>
      Effect.tryPromise({
        try: async () => ({
          annotation,
          identity: await digest([
            annotation.marketplaceDomain,
            annotation.bookTitle,
            buildAnnotationDeterministicIdInput({ annotation }),
          ]),
          fingerprint: await digest(annotation),
        }),
        catch: (error) => error,
      }),
    { concurrency: "unbounded" },
  );
}

async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

/** What was saved before counts only while the sync time stays at `lastSyncAt`. */
function getSavedVersions(
  held: KindleHeldHighlights | null,
  lastSyncAt: string | null,
): KindleSavedVersions {
  return held?.lastSyncAt === lastSyncAt ? held.savedVersions : {};
}

/** Leaves out each highlight whose latest saved version is the same. */
export function selectUnsavedAnnotations(params: {
  highlights: FingerprintedHighlight[];
  held: KindleHeldHighlights | null;
  lastSyncAt: string | null;
}): KindleImportAnnotation[] {
  const saved = getSavedVersions(params.held, params.lastSyncAt);
  return params.highlights
    .filter(
      ({ identity, fingerprint }) => !saved[identity]?.includes(fingerprint),
    )
    .map(({ annotation }) => annotation);
}

/** A saved version of a highlight replaces the earlier one, as it does in Memex. */
export function getNextHeldHighlights(params: {
  highlights: FingerprintedHighlight[];
  unmatched: Set<KindleImportAnnotation>;
  held: KindleHeldHighlights | null;
  lastSyncAt: string | null;
}): KindleHeldHighlights {
  const { highlights, unmatched, held, lastSyncAt } = params;
  const latest: KindleSavedVersions = {};
  const unmatchedHighlights: string[] = [];
  for (const { annotation, identity, fingerprint } of highlights) {
    if (unmatched.has(annotation)) unmatchedHighlights.push(fingerprint);
    else (latest[identity] ??= []).push(fingerprint);
  }
  return {
    lastSyncAt,
    savedVersions: { ...getSavedVersions(held, lastSyncAt), ...latest },
    unmatchedHighlights,
  };
}

/** False when the highlights without a book are the ones of the last message. */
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
