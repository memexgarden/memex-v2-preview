import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

/**
 * Links a highlight without an owner to a page. The highlight can be on a page
 * of each account that saved it, and a link does not name its account. So the
 * other links go only when no other account has the highlight.
 *
 * The order of the steps keeps the link of another account: that account saves
 * its library entry before its link. If its link is in the list, the check
 * finds its entry. If it saves the link later, the link is newer than
 * `savedBefore`. The last saved link always stays, also after two moves at the
 * same time.
 */
export function linkSharedSelector(params: {
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
  selectorId: string;
  targetId: string;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { selectorId, targetId } = params;
    const { pageInteractions } = params.storage;
    yield* pageInteractions.saveSelectorTarget({ selectorId, targetId });
    const [lastSaved, ...earlier] =
      yield* pageInteractions.listSelectorTargets(selectorId);
    if (!lastSaved || earlier.length === 0) return;
    if (yield* pageInteractions.isInSeveralLibraries(selectorId)) return;
    yield* pageInteractions.deleteSelectorTargets({
      linkIds: earlier.map((link) => link.id),
      savedBefore: lastSaved.created_at,
    });
  });
}
