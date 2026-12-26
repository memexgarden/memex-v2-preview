import { Effect } from "effect";
import { assertNoteTagsAreAccessible } from "./assert-note-tags-are-accessible";
import { ContentEntityNotSavableError } from "./content-entity-not-savable-error";
import { listClosedSegmentPages } from "./list-closed-segment-pages";
import { listSaveTargetIds } from "./list-save-target-ids";
import {
  isUuidString,
  type FunctionHandlerDeps,
} from "./save-content-entity-shared";
import {
  isOpenThroughShare,
  listOpenIds,
  type AccessCheck,
} from "./save-target-access";

/**
 * Refuses a save that links to an item that the user cannot open. A missing
 * item gets the same answer, so the answer does not tell which IDs exist.
 */
export function assertSaveTargetsAreAccessible(params: {
  payload: AccessCheck["payload"];
  deps: FunctionHandlerDeps;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { payload, deps } = params;
    const { userId } = deps;
    const { highlightTargetIds, noteReferenceIds } = listSaveTargetIds(payload);
    const targetIds = [
      ...new Set([...highlightTargetIds, ...noteReferenceIds]),
    ];
    // Only another backend service saves without a user.
    if (!userId) return;
    yield* assertNoteTagsAreAccessible({
      payload,
      userId,
      views: deps.storage.views,
      sharing: deps.storage.sharing,
    });
    if (targetIds.length === 0) return;
    if (!targetIds.every(isUuidString)) {
      return yield* Effect.fail(new ContentEntityNotSavableError());
    }

    const check = { payload, deps, userId };
    const openIds = yield* listOpenIds(check, targetIds);
    for (const targetId of targetIds) {
      if (openIds.has(targetId)) continue;
      if (!(yield* isOpenThroughShare(check, targetId))) {
        return yield* Effect.fail(new ContentEntityNotSavableError());
      }
    }
    yield* listClosedSegmentPages({ ...check, noteReferenceIds });
  });
}
