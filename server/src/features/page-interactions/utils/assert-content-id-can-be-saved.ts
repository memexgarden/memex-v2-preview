import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { belongsToAnotherAccount } from "./belongs-to-another-account";
import { ContentEntityNotSavableError } from "./content-entity-not-savable-error";
import { hasCallerChosenId } from "./has-caller-chosen-id";
import { isDeterministicSharedSegmentSelector } from "./is-deterministic-shared-segment-selector";
import {
  isUuidString,
  type ContentEntity,
  type FunctionHandlerDeps,
} from "./save-content-entity-shared";

/** Refuses the ID of an item of another account for the content of a save. */
export function assertContentIdCanBeSaved(params: {
  data: Partial<ContentEntity>;
  userId: string;
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { data, userId } = params;
    const { id, external_id: externalId, type } = data;
    const { pageInteractions } = params.storage;
    // A page can carry the ID of a shared copy. Its save uses another ID.
    // All accounts share a text or transcript segment under one computed ID.
    if (
      !hasCallerChosenId(type) ||
      !isUuidString(id) ||
      isDeterministicSharedSegmentSelector(data)
    ) {
      return;
    }

    const stored = yield* attempt(() =>
      pageInteractions.getStoredContentEntity({ contentEntityId: id }),
    );
    if (!stored || !belongsToAnotherAccount(stored, userId)) return;

    // The save prefers the user's own copy of the same address to the ID.
    const ownCopies =
      type && type !== "selector" && externalId
        ? yield* pageInteractions.listOwnedContentRows({
            type,
            externalId,
            userId,
          })
        : [];
    if (ownCopies.length === 0) {
      return yield* Effect.fail(new ContentEntityNotSavableError());
    }
  });
}
