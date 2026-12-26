import { Effect } from "effect";
import type { SearchEntitiesFilters } from "@app/common/features/search/types";
import {
  collectPositiveViewExpressionTagIds,
  type ViewExpression,
} from "@app/common/features/views/types";
import {
  hasViewExpressionQueryNode,
  resolveViewExpressionQueriesEffect,
} from "~/features/core/utils/qdrant-keyword-match";
import type { SearchViewKeywordsStorageInterface } from "../storage/types";
import type { QdrantFilter, QdrantLexicalReader } from "../types";

function normalizeIds(ids: readonly string[] | undefined): string[] {
  if (!ids?.length) return [];
  return [...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0))];
}

function buildViewQdrantFilter(params: {
  viewOwnerId: string;
  ownerLibraryIds: ReadonlySet<string>;
  universeIds: readonly string[];
}): QdrantFilter {
  const externalIds = params.universeIds.filter(
    (id) => !params.ownerLibraryIds.has(id),
  );
  if (externalIds.length === 0) {
    return {
      must: [{ key: "user_ids", match: { value: params.viewOwnerId } }],
    };
  }
  return {
    should: [
      { key: "user_ids", match: { value: params.viewOwnerId } },
      { key: "content_id", match: { any: externalIds } },
    ],
  };
}

/**
 * Evaluates a saved view expression against the view's pre-filtered universe
 * (owner library + positive-tag items) using Qdrant for any `query` nodes and
 * `memex_search_view_expression_content_ids` in PostgreSQL for all rules.
 */
export const resolveViewExpressionContentEntityIds = Effect.fnUntraced(
  function* (params: {
    viewId: string;
    viewOwnerId: string;
    expression: ViewExpression;
    viewStorage: SearchViewKeywordsStorageInterface;
    qdrant?: QdrantLexicalReader;
    ownerLibraryIds?: Effect.Effect<string[], unknown>;
    refinementExpression?: ViewExpression;
    restrictToContentEntityId?: string;
  }): Effect.fn.Return<string[], unknown> {
    const { viewStorage } = params;
    const positiveTagIds = yield* Effect.try({
      try: () => collectPositiveViewExpressionTagIds(params.expression),
      catch: (error) => error,
    });

    if (params.restrictToContentEntityId != null) {
      const contentEntityId = params.restrictToContentEntityId.trim();
      if (!contentEntityId) return [];
      const inUniverse =
        (yield* viewStorage.isContentEntityInLibrary({
          userId: params.viewOwnerId,
          contentEntityId,
        })) ||
        (yield* viewStorage.hasAnyContentEntityTag({
          contentEntityId,
          tagIds: positiveTagIds,
        }));
      if (!inUniverse) return [];

      const writerUserIds = yield* viewStorage.listViewWriterUserIds(
        params.viewId,
      );
      const enrichedExpression = yield* resolveViewExpressionQueriesEffect({
        expression: params.expression,
        filter: {
          must: [{ key: "content_id", match: { value: contentEntityId } }],
        },
        qdrant: params.qdrant,
      });
      const effectiveExpression = params.refinementExpression
        ? {
            type: "group",
            operator: "AND",
            children: [enrichedExpression, params.refinementExpression],
          }
        : enrichedExpression;
      return yield* viewStorage.evaluateViewExpressionContentIds({
        expression: effectiveExpression,
        viewOwnerId: params.viewOwnerId,
        tagUserIds: normalizeIds([params.viewOwnerId, ...writerUserIds]),
        universeContentIds: [contentEntityId],
      });
    }

    const [writerUserIds, ownerLibraryIds, taggedIds] = yield* Effect.all(
      [
        viewStorage.listViewWriterUserIds(params.viewId),
        params.ownerLibraryIds ??
          viewStorage.listUserLibraryContentIds(params.viewOwnerId),
        viewStorage.listContentIdsByPositiveTagIds(positiveTagIds),
      ],
      { concurrency: "unbounded" },
    );
    const ownerLibrarySet = new Set(ownerLibraryIds);
    const universeIds = normalizeIds([...ownerLibraryIds, ...taggedIds]);
    if (universeIds.length === 0) return [];

    const enrichedExpression = yield* resolveViewExpressionQueriesEffect({
      expression: params.expression,
      filter: buildViewQdrantFilter({
        viewOwnerId: params.viewOwnerId,
        ownerLibraryIds: ownerLibrarySet,
        universeIds,
      }),
      qdrant: params.qdrant,
    });
    const effectiveExpression = params.refinementExpression
      ? {
          type: "group",
          operator: "AND",
          children: [enrichedExpression, params.refinementExpression],
        }
      : enrichedExpression;
    return yield* viewStorage.evaluateViewExpressionContentIds({
      expression: effectiveExpression,
      viewOwnerId: params.viewOwnerId,
      tagUserIds: normalizeIds([params.viewOwnerId, ...writerUserIds]),
      universeContentIds: universeIds,
    });
  },
);

/**
 * Resolves any saved-view keyword (`query`) rules in `filters.viewIds` and
 * `filters.scopeExpression` via Qdrant before passing filters to SQL search
 * RPCs. Views without `query` nodes remain in `filters.viewIds` untouched.
 */
export const resolveSearchFilterViewKeywords = Effect.fnUntraced(function* <
  TFilters extends SearchEntitiesFilters,
>(params: {
  userId: string;
  filters: TFilters;
  viewStorage: SearchViewKeywordsStorageInterface;
  qdrant?: QdrantLexicalReader;
}): Effect.fn.Return<TFilters, unknown> {
  const viewIds = normalizeIds(params.filters.viewIds);
  const scopeHasQuery = hasViewExpressionQueryNode(
    params.filters.scopeExpression,
  );
  if (viewIds.length === 0 && !scopeHasQuery) {
    return params.filters;
  }

  let nextFilters: TFilters = params.filters;
  const resolvedViewUserIds = new Set<string>([params.userId]);

  if (viewIds.length > 0) {
    const { viewStorage } = params;
    const views = yield* viewStorage.listViewsByIds(viewIds);
    const queryViews = views.filter((view) =>
      hasViewExpressionQueryNode(view.expression),
    );

    if (queryViews.length > 0) {
      const nonOwnedQueryViewIds = queryViews
        .filter((view) => view.userId !== params.userId)
        .map((view) => view.id);
      const accessibleSharedViewIds =
        nonOwnedQueryViewIds.length > 0
          ? yield* viewStorage.listAccessibleSharedViewIds({
              userId: params.userId,
              viewIds: nonOwnedQueryViewIds,
            })
          : new Set<string>();

      const ownerLibraryCache = new Map<string, string[]>();
      const getOwnerLibrary = (ownerId: string) => {
        const cached = ownerLibraryCache.get(ownerId);
        if (cached) return Effect.succeed(cached);
        return viewStorage
          .listUserLibraryContentIds(ownerId)
          .pipe(
            Effect.tap((loaded) =>
              Effect.sync(() => ownerLibraryCache.set(ownerId, loaded)),
            ),
          );
      };

      const queryViewIds = new Set(queryViews.map((view) => view.id));
      const resolvedContentIds: string[] = [];

      for (const view of queryViews) {
        const canAccess =
          view.userId === params.userId || accessibleSharedViewIds.has(view.id);
        if (!canAccess) continue;
        resolvedViewUserIds.add(view.userId);

        const matchedIds = yield* resolveViewExpressionContentEntityIds({
          viewId: view.id,
          viewOwnerId: view.userId,
          expression: view.expression as ViewExpression,
          viewStorage,
          qdrant: params.qdrant,
          ownerLibraryIds: getOwnerLibrary(view.userId),
        });
        resolvedContentIds.push(...matchedIds);
      }

      const remainingViewIds = viewIds.filter(
        (viewId) => !queryViewIds.has(viewId),
      );
      const mergedContentEntityIds = normalizeIds([
        ...(nextFilters.contentEntityIds ?? []),
        ...resolvedContentIds,
      ]);

      nextFilters = {
        ...nextFilters,
        viewIds: remainingViewIds,
        contentEntityIds: mergedContentEntityIds,
        // Preserve SQL's default (`include_user_library = false` when
        // `p_view_ids` was non-empty) so a 0-match keyword view does
        // not silently fall back to the full user library.
        includeUserLibrary: nextFilters.includeUserLibrary ?? false,
      };
    }
  }

  if (scopeHasQuery) {
    const explicitIds = normalizeIds(nextFilters.contentEntityIds);
    const scopeFilter: QdrantFilter =
      nextFilters.includeUserLibrary === false &&
      (nextFilters.viewIds?.length ?? 0) === 0 &&
      explicitIds.length > 0
        ? { must: [{ key: "content_id", match: { any: explicitIds } }] }
        : resolvedViewUserIds.size > 1
          ? {
              should: [
                {
                  key: "user_ids",
                  match: { any: [...resolvedViewUserIds] },
                },
                ...(explicitIds.length > 0
                  ? [
                      {
                        key: "content_id",
                        match: { any: explicitIds },
                      },
                    ]
                  : []),
              ],
            }
          : explicitIds.length > 0
            ? {
                should: [
                  {
                    key: "user_ids",
                    match: { value: params.userId },
                  },
                  {
                    key: "content_id",
                    match: { any: explicitIds },
                  },
                ],
              }
            : {
                must: [
                  {
                    key: "user_ids",
                    match: { value: params.userId },
                  },
                ],
              };

    const resolvedScopeExpression = yield* resolveViewExpressionQueriesEffect({
      expression: nextFilters.scopeExpression,
      filter: scopeFilter,
      qdrant: params.qdrant,
    });
    nextFilters = {
      ...nextFilters,
      scopeExpression: resolvedScopeExpression as ViewExpression,
    };
  }

  return nextFilters;
});
