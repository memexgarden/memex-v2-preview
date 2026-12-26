import { Effect } from "effect";
import type {
  ExecuteViewSearchInput,
  ExecuteViewSearchOutput,
} from "@app/common/features/views/types";
import { collectViewExpressionTagIds } from "@app/common/features/views/types";
import type {
  SearchIncludeNotesOption,
  SearchResultEntity,
} from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { readEffect } from "~/features/core/utils/read-effect";
import type { ViewSearchContext } from "../types";
import { searchViewContent } from "./search-view-content";
import type { ViewAccess } from "./view-read-access-cache";
import {
  assertCompiledViewExpression,
  EMPTY_VIEW_SEARCH_RESULT,
  normalizeStringArray,
  requireViewsStorage,
} from "./view-helpers";
import { buildRequestedTagScopeExpression } from "./views-helpers";

/**
 * The search runs as the view owner, so a tag from outside the view would show
 * a reader more of the library than the owner shares.
 */
function resolveRequestedTagScope(
  executableScope: ViewAccess["executableScope"],
  tagIds: ExecuteViewSearchInput["tagIds"],
) {
  assertCompiledViewExpression(executableScope.expression);
  const requestedTagIds = normalizeStringArray(tagIds);
  if (requestedTagIds) {
    const allowedTagIds = new Set(
      collectViewExpressionTagIds(executableScope.expression),
    );
    if (requestedTagIds.some((tagId) => !allowedTagIds.has(tagId))) {
      throw new Error("View tag filters must stay within the view");
    }
  }
  return buildRequestedTagScopeExpression(requestedTagIds);
}

/** Searches a view that the caller may read, and orders its results by relevance. */
export const searchWithinView = Effect.fn("Views.searchWithinView")(function* ({
  input,
  access: { view, executableScope },
  context,
  viewsStorage,
  resolveViewExpressionContentEntityIds,
}: {
  input: ExecuteViewSearchInput;
  access: Pick<ViewAccess, "view" | "executableScope">;
  context: ViewSearchContext;
  viewsStorage: FunctionHandlerDeps["storage"]["views"];
  resolveViewExpressionContentEntityIds: FunctionHandlerDeps["searchWorkflow"]["resolveViewExpressionContentEntityIds"];
}): Effect.fn.Return<ExecuteViewSearchOutput, unknown> {
  const requestedTagScopeExpression = yield* Effect.try({
    try: () => resolveRequestedTagScope(executableScope, input.tagIds),
    catch: (error) => error,
  });

  // Search runs as the view owner, so other readers must not get the
  // owner's private notes.
  const includeNotes: SearchIncludeNotesOption | undefined =
    context.userId === view.userId
      ? view.scope.defaults?.includeNotes
      : view.scope.defaults?.includeNotes
        ? { personal: true, excludePrivate: true }
        : false;

  const relevanceFilter = view.aiFilters.find(
    (filter) => filter.relevanceRubric != null,
  );
  if (!relevanceFilter) {
    return yield* searchViewContent(context.search, {
      userId: view.userId,
      viewIds: [view.id],
      includeUserLibrary: false,
      scopeExpression: requestedTagScopeExpression,
      query: input.query?.trim() || undefined,
      rewriteQuery: input.rewriteQuery,
      forceFullQueryProcessing: input.forceFullQueryProcessing,
      contentTypes: input.contentTypes,
      timeRange: input.timeRange,
      sortBy: input.sortBy ?? view.scope.defaults?.sortBy,
      offset: input.offset,
      limit: input.limit,
      enableRerank: input.enableRerank,
      rerankWindow: input.rerankWindow,
      includeChunkContext: input.includeChunkContext,
      includeNotes,
    });
  }

  let finalContentEntityIds = yield* readEffect((signal) =>
    resolveViewExpressionContentEntityIds({
      viewId: view.id,
      viewOwnerId: view.userId,
      expression: executableScope.expression,
      refinementExpression: requestedTagScopeExpression,
      signal,
    }),
  );
  if (finalContentEntityIds.length === 0) {
    return {
      ...EMPTY_VIEW_SEARCH_RESULT,
      meta: {
        ...EMPTY_VIEW_SEARCH_RESULT.meta,
        offset: input.offset ?? 0,
        limit: input.limit ?? 30,
      },
    };
  }

  const views = yield* Effect.try({
    try: () => requireViewsStorage(viewsStorage),
    catch: (error) => error,
  });
  const relevanceClassifications =
    yield* views.listCurrentRelevanceClassifications({
      userId: view.userId,
      viewId: view.id,
      aiFilterId: relevanceFilter.id,
      revision: relevanceFilter.relevanceRevision ?? view.revision,
      contentEntityIds: finalContentEntityIds,
    });
  finalContentEntityIds = finalContentEntityIds.filter(
    (contentEntityId) =>
      relevanceClassifications.get(contentEntityId)?.relevanceScore != null,
  );

  if (finalContentEntityIds.length === 0) {
    return {
      ...EMPTY_VIEW_SEARCH_RESULT,
      meta: {
        ...EMPTY_VIEW_SEARCH_RESULT.meta,
        offset: input.offset ?? 0,
        limit: input.limit ?? 30,
      },
    };
  }

  const compareRelevanceOrder = (leftId: string, rightId: string) => {
    const scoreOrder =
      (relevanceClassifications.get(rightId)?.relevanceScore ?? 0) -
      (relevanceClassifications.get(leftId)?.relevanceScore ?? 0);
    return scoreOrder !== 0 ? scoreOrder : leftId.localeCompare(rightId);
  };
  const canApplyRelevancePagination =
    !input.query?.trim() &&
    !(input.contentTypes?.length ?? 0) &&
    input.timeRange == null;
  const requestedOffset = input.offset ?? 0;
  const requestedLimit = input.limit ?? 30;
  const relevanceOrderedIds = canApplyRelevancePagination
    ? [...finalContentEntityIds].sort(compareRelevanceOrder)
    : finalContentEntityIds;
  const searchContentEntityIds = canApplyRelevancePagination
    ? relevanceOrderedIds.slice(
        requestedOffset,
        requestedOffset + requestedLimit,
      )
    : finalContentEntityIds;
  if (canApplyRelevancePagination && searchContentEntityIds.length === 0) {
    return {
      ...EMPTY_VIEW_SEARCH_RESULT,
      meta: {
        ...EMPTY_VIEW_SEARCH_RESULT.meta,
        offset: requestedOffset,
        limit: requestedLimit,
        hasMore: false,
      },
    };
  }

  const searchOutput = yield* searchViewContent(context.search, {
    userId: view.userId,
    query: input.query?.trim() || undefined,
    rewriteQuery: input.rewriteQuery,
    forceFullQueryProcessing: input.forceFullQueryProcessing,
    contentEntityIds: searchContentEntityIds,
    includeUserLibrary: false,
    contentTypes: input.contentTypes,
    timeRange: input.timeRange,
    sortBy: input.sortBy ?? view.scope.defaults?.sortBy,
    offset: canApplyRelevancePagination ? 0 : input.offset,
    limit: canApplyRelevancePagination
      ? searchContentEntityIds.length
      : input.limit,
    enableRerank: input.enableRerank,
    rerankWindow: input.rerankWindow,
    includeChunkContext: input.includeChunkContext,
    includeNotes,
  });

  const decoratedResults: SearchResultEntity[] = searchOutput.results.map(
    (result) => {
      const classification = relevanceClassifications.get(result.id);
      return {
        ...result,
        ...(classification?.relevanceScore != null
          ? {
              relevanceScore: classification.relevanceScore,
              relevanceExplanation: classification.explanation,
            }
          : {}),
      };
    },
  );
  decoratedResults.sort((left, right) =>
    compareRelevanceOrder(left.id, right.id),
  );
  if (!canApplyRelevancePagination) {
    return { ...searchOutput, results: decoratedResults };
  }
  const nextOffset = requestedOffset + searchContentEntityIds.length;
  const hasMore = nextOffset < relevanceOrderedIds.length;
  return {
    ...searchOutput,
    results: decoratedResults,
    meta: {
      ...searchOutput.meta,
      offset: requestedOffset,
      limit: requestedLimit,
      returnedCount: decoratedResults.length,
      hasMore,
      ...(hasMore ? { nextOffset } : { nextOffset: undefined }),
    },
  };
});
