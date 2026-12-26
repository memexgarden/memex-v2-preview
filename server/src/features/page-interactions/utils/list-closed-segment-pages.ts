import { Effect } from "effect";
import { ContentEntityNotSavableError } from "./content-entity-not-savable-error";
import {
  isOpenThroughShare,
  listOpenIds,
  type AccessCheck,
} from "./save-target-access";

/**
 * A note on a text segment also links to the pages of the segment. Accounts
 * share one segment for their own copies of a page, so some of these pages can
 * be closed to the user. Returns those, for the save to leave out, and refuses
 * a note on a segment without any page that the user can open.
 */
export function listClosedSegmentPages({
  noteReferenceIds,
  ...check
}: AccessCheck & { noteReferenceIds: string[] }): Effect.Effect<
  string[],
  unknown
> {
  return Effect.gen(function* () {
    if (noteReferenceIds.length === 0) return [];
    const segments =
      yield* check.deps.storage.pageInteractions.listSegmentPages({
        userId: check.userId,
        referenceIds: noteReferenceIds,
      });
    const pageIds = [
      ...new Set(segments.flatMap((segment) => segment.pageIds)),
    ];
    if (pageIds.length === 0) return [];

    const openIds = yield* listOpenIds(check, pageIds);
    for (const segment of segments) {
      if (segment.pageIds.length === 0) continue;
      let isOpen = segment.pageIds.some((id) => openIds.has(id));
      for (const pageId of segment.pageIds) {
        if (isOpen) break;
        isOpen = yield* isOpenThroughShare(check, pageId);
        if (isOpen) openIds.add(pageId);
      }
      if (!isOpen) {
        return yield* Effect.fail(new ContentEntityNotSavableError());
      }
    }
    return pageIds.filter((id) => !openIds.has(id));
  });
}
