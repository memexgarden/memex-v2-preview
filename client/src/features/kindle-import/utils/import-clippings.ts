import { Effect } from "effect";
import type { KindleClippingEntry } from "@app/common/features/kindle-clippings/types";
import type { KindleDashboardImportContentLookup } from "./dashboard-import";
import {
  mapHighlightIds,
  readExistingSelectorIds,
  type KindleNoteIds,
} from "./existing-content";

export type ImportClipping = KindleClippingEntry & KindleNoteIds;

export function getClippingText(clipping: KindleClippingEntry): string {
  return (
    clipping.content?.trim() ||
    clipping.rawMetadata.trim() ||
    clipping.type.trim()
  );
}

export function findNewClippings(params: {
  userId: string;
  clippings: KindleClippingEntry[];
  contentLookup: KindleDashboardImportContentLookup;
}) {
  return Effect.gen(function* () {
    const candidates = yield* Effect.forEach(
      params.clippings,
      (clip) => {
        const text = getClippingText(clip);
        // A file can put a different quote at the same index, or move a quote.
        const key = JSON.stringify([
          params.userId,
          clip.bookKey,
          clip.type,
          clip.locationStart,
          clip.locationEnd,
          clip.pageStart,
          clip.pageEnd,
          text,
        ]);
        const ids = (id: string) =>
          mapHighlightIds({
            noteKey: `kindle-clipping:${id}`,
            selectorKey: `kindle-selector:${id}`,
            text,
          });
        return Effect.all({
          clip: Effect.succeed(clip),
          current: ids(key),
          legacy: ids(clip.id),
        });
      },
      { concurrency: "unbounded" },
    );
    const existing = yield* readExistingSelectorIds(
      candidates.flatMap(({ current, legacy }) => [current, legacy]),
      (contentIds) =>
        Effect.tryPromise({
          try: () =>
            params.contentLookup.getContentEntities({
              contentIds,
              includeSelectors: true,
            }),
          catch: (error) => error,
        }),
    );
    const byBook = new Map<string, ImportClipping[]>();
    for (const { clip, current, legacy } of candidates) {
      if (existing.has(current.selectorId) || existing.has(legacy.selectorId))
        continue;
      existing.add(current.selectorId);
      const highlights = byBook.get(clip.bookKey) ?? [];
      highlights.push({ ...clip, ...current });
      byBook.set(clip.bookKey, highlights);
    }
    return byBook;
  });
}
