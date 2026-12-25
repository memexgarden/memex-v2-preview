import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { belongsToAnotherAccount } from "./belongs-to-another-account";
import { ContentEntityNotSavableError } from "./content-entity-not-savable-error";
import {
  isUuidString,
  type FunctionHandlerDeps,
} from "./save-content-entity-shared";

/** Only their author writes the relationships of these types. */
const AUTHORED_TYPES = new Set<string>([
  "annotation",
  "chatThread",
  "selector",
]);

/**
 * A relationship belongs to its source. The source can be content of the user,
 * content without an owner, a shared selector, or a page that another account
 * shared and that is in the library of the user.
 */
export function assertRelationshipSourceCanBeSaved(params: {
  storage: Pick<FunctionHandlerDeps["storage"], "pageInteractions">;
  userId: string | null | undefined;
  sourceContentId: string;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { userId, sourceContentId } = params;
    // Only another backend service saves without a user.
    if (!userId || !isUuidString(sourceContentId)) return;

    const { pageInteractions } = params.storage;
    const libraryEntry = yield* attempt(() =>
      pageInteractions.lookupUserLibraryRowByAnyId({
        userId,
        idOrContentId: sourceContentId,
      }),
    );
    const source = yield* attempt(() =>
      pageInteractions.getStoredContentEntity({
        contentEntityId: libraryEntry?.content_id ?? sourceContentId,
      }),
    );
    if (
      source &&
      belongsToAnotherAccount(source, userId) &&
      (!libraryEntry || AUTHORED_TYPES.has(source.type))
    ) {
      return yield* Effect.fail(new ContentEntityNotSavableError());
    }
  });
}
