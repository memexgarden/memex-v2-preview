import { Effect } from "effect";
import type { ViewScopeV1 } from "@app/common/features/views/types";
import { attempt } from "../../core/utils/attempt";
import { hasViewExpressionQueryNode } from "../../core/utils/qdrant-keyword-match";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";

/**
 * Whether a shared view with a text query shows the item to the user. The
 * access rule of the database leaves out these views, because only the search
 * index knows their matches.
 */
export function isShownInSharedKeywordView(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  contentEntityId: string;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const { deps, userId, contentEntityId } = params;
    const { views, searchViewKeywords } = deps.storage;
    if (!views) {
      return yield* Effect.fail(new Error("Views storage is not configured"));
    }
    const [owned, granted] = yield* Effect.all(
      [views.listOwnedViews(userId), views.listGrantedViewResources(userId)],
      { concurrency: "unbounded" },
    );
    const viewsById = new Map(
      [...owned, ...granted.map(({ view }) => view)].map((view) => [
        view.id,
        view,
      ]),
    );

    for (const view of viewsById.values()) {
      const { expression } = view.scope as ViewScopeV1;
      if (!hasViewExpressionQueryNode(expression)) continue;

      // Any account can put its own tag on an item. As in the rule of the
      // database, the item must be in the library of the owner or of a writer.
      const libraryUserIds = [
        view.user_id,
        ...(yield* searchViewKeywords.listViewWriterUserIds(view.id)),
      ];
      const isInLibrary = yield* Effect.forEach(
        libraryUserIds,
        (libraryUserId) =>
          searchViewKeywords.isContentEntityInLibrary({
            userId: libraryUserId,
            contentEntityId,
          }),
        { concurrency: 5 },
      );
      if (!isInLibrary.includes(true)) continue;

      const shownIds = yield* attempt(() =>
        deps.searchWorkflow.resolveViewExpressionContentEntityIds({
          viewId: view.id,
          viewOwnerId: view.user_id,
          expression,
          restrictToContentEntityId: contentEntityId,
        }),
      );
      if (shownIds.includes(contentEntityId)) return true;
    }
    return false;
  });
}
