import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";

// The database limits the number of rows of one answer.
const MAX_NOTES_PER_READ = 200;

export type KindleNoteIds = { noteId: string; selectorId: string };

/**
 * The notes that the account already has in Memex, with the same quote. Two
 * highlights can have the same note ID, because it can be a position. The
 * selector ID also depends on the text.
 */
export function readExistingNoteIds(
  notes: KindleNoteIds[],
  read: (contentIds: string[]) => Effect.Effect<ContentEntity[], unknown>,
): Effect.Effect<Set<string>, unknown> {
  const batches: string[][] = [];
  for (let start = 0; start < notes.length; start += MAX_NOTES_PER_READ) {
    batches.push(
      notes
        .slice(start, start + MAX_NOTES_PER_READ)
        .flatMap(({ noteId, selectorId }) => [noteId, selectorId]),
    );
  }
  return Effect.forEach(batches, read).pipe(
    Effect.map((entities) => {
      const existing = new Set(entities.flat().map(({ id }) => id));
      return new Set(
        notes
          .filter(
            ({ noteId, selectorId }) =>
              existing.has(noteId) && existing.has(selectorId),
          )
          .map(({ noteId }) => noteId),
      );
    }),
  );
}
