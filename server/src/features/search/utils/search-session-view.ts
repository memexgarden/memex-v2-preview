import { Effect } from "effect";
import { prepareSearchRequestBase } from "@app/common/features/search/utils/prepare-search-request";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { SearchSessionRankedList } from "./search-session-store";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { readEffect } from "../../core/utils/read-effect";
import {
  resolvePureContentTypeNarrowingTypes,
  resolveEligibleContentIdsFromResultTypes,
  resolveSearchSessionView,
} from "./search-session-scope";
import { compileQdrantSearchScope } from "./qdrant-scope";
import {
  getDirectRpcAuthContext,
  getRequestScopedPageInteractionsStorage,
  getSearchRouting,
} from "./search-retrieval-access";
import { buildSearchFilterRpcParams } from "./search-rpc-params";
import type { SearchFlowInput } from "../logic/types";

/** Whether a request filters its query's results beyond the list's scope. */
export const hasSearchSessionNarrowingFilters = (
  input: SearchFlowInput,
  baseInput: SearchFlowInput,
): boolean =>
  JSON.stringify(input.scopeExpression ?? null) !==
    JSON.stringify(baseInput.scopeExpression ?? null) ||
  Boolean(input.tagName || input.tagId || input.tag) ||
  (input.tag_ids?.length ?? 0) > 0 ||
  (input.contentTypes?.length ?? 0) > 0 ||
  (input.siteDomains?.length ?? 0) > 0 ||
  (input.namedEntityIds?.length ?? 0) > 0 ||
  input.dateFrom != null ||
  input.dateTo != null ||
  input.timeRange?.start != null ||
  input.timeRange?.end != null;

export const prepareSearchSessionFilters = (params: {
  input: SearchFlowInput;
  deps: FunctionHandlerDeps;
  userId: string;
}): Effect.Effect<PreparedSearchRequest["searchParams"]["filters"], unknown> =>
  readEffect(() =>
    prepareSearchRequestBase(
      {
        userId: params.userId,
        getTagIdsByName: (resolvedUserId, tagNames) =>
          params.deps.storage.pageInteractions.getTagIdsByName(
            resolvedUserId,
            tagNames,
          ),
      },
      params.input,
    ),
  ).pipe(Effect.map((prepared) => prepared.searchParams.filters));

/**
 * The content that passes a request's filters, from the same scope
 * resolution that a fresh search of the request would use.
 */
const loadSearchScopeContentIds = Effect.fnUntraced(function* (params: {
  input: SearchFlowInput;
  deps: FunctionHandlerDeps;
  userId: string;
  listContentIds: string[];
}): Effect.fn.Return<Set<string>, unknown> {
  const authContext = yield* Effect.try({
    try: () => getDirectRpcAuthContext(params.deps),
    catch: (error) => error,
  });
  let filters = yield* prepareSearchSessionFilters(params);
  // Only the list's own content can pass, so the filters are checked
  // against that content alone and not against the whole library.
  let contentEntityIds = params.listContentIds;
  if ((filters.namedEntityIds?.length ?? 0) > 0) {
    const namedEntityContentIds = new Set(
      yield* readEffect((signal) =>
        getRequestScopedPageInteractionsStorage(
          params.deps,
          signal,
        ).resolveNamedEntityScopedContentEntityIds({
          user_id: params.userId,
          filters,
          withinContentEntityIds: params.listContentIds,
        }),
      ),
    );
    contentEntityIds = contentEntityIds.filter((contentId) =>
      namedEntityContentIds.has(contentId),
    );
  }
  if (contentEntityIds.length === 0) {
    return new Set();
  }
  const scopedFilters = {
    ...filters,
    // contentEntityIdsOnly ignores viewIds in SQL; avoid resolving them.
    viewIds: [],
    contentEntityIds,
    includeUserLibrary: false,
  };
  filters = yield* readEffect((signal) =>
    params.deps.searchWorkflow.resolveSearchFilterViewKeywords({
      userId: params.userId,
      filters: scopedFilters,
      signal,
    }),
  );
  const rows = yield* params.deps.services.search.executeSearchRpc({
    apiUrl: getSearchRouting(params.deps).restUrl,
    rpcName: "qdrant_search_content_scope_v1",
    apiKey: authContext.apiKey,
    authorizationHeader: authContext.authorizationHeader,
    payload: {
      p_search_params: {
        p_user_id: params.userId,
        ...buildSearchFilterRpcParams(filters),
        // The scope starts from the list's content alone, so a
        // tag filter does not collect every item of the tag.
        p_ranking_config: {
          siteDomains: filters.siteDomains,
          contentEntityIdsOnly: true,
        },
      },
    },
  });
  const scope = yield* Effect.try({
    try: () => compileQdrantSearchScope(rows),
    catch: (error) => error,
  });

  return new Set(scope.contentIds);
});

/**
 * Answers a request from the ranked result list of its query, when a recent
 * search stored one that covers the request.
 */
export const sessionView = Effect.fnUntraced(function* (params: {
  input: SearchFlowInput;
  baseInput: SearchFlowInput;
  deps: FunctionHandlerDeps;
  userId: string;
  session: SearchSessionRankedList;
  signature: string;
  memoize: boolean;
}) {
  const { session, signature } = params;
  const cache = params.memoize ? session.entry.filteredViews : undefined;
  const cached = cache?.get(signature);
  if (cached) return cached;
  let eligibleContentIds: Set<string> | undefined;
  if (hasSearchSessionNarrowingFilters(params.input, params.baseInput)) {
    const pureContentTypeNarrowingTypes = resolvePureContentTypeNarrowingTypes({
      input: params.input,
      baseInput: params.baseInput,
    });
    if (pureContentTypeNarrowingTypes) {
      eligibleContentIds = resolveEligibleContentIdsFromResultTypes({
        contentIdByResultId: session.payload.resultContentIdsByResultId,
        resultTypesByResultId: session.payload.resultTypesByResultId,
        allowedContentTypes: pureContentTypeNarrowingTypes,
      });
    }
    if (eligibleContentIds == null) {
      eligibleContentIds = yield* loadSearchScopeContentIds({
        input: params.input,
        deps: params.deps,
        userId: params.userId,
        listContentIds: [
          ...new Set(Object.values(session.payload.resultContentIdsByResultId)),
        ],
      });
    }
  }
  const view = resolveSearchSessionView({
    rankedResultIds: session.payload.baseResultIds,
    contentIdByResultId: session.payload.resultContentIdsByResultId,
    eligibleContentIds,
    shownFirstPageResultIds:
      session.payload.originRequestHash === signature
        ? session.payload.originFirstPageResultIds
        : undefined,
  });
  const result = { ids: view, eligibleContentIds };
  if (cache && session.entry.filteredViews === cache) {
    cache.set(signature, result);
    params.deps.searchWorkflow.searchSessionStore.resize(session.entry);
  }
  return result;
});

export const hasQueryDerivedSearchFilters = (
  searchFilters: PreparedSearchRequest["searchParams"]["filters"],
  requestFilters: PreparedSearchRequest["searchParams"]["filters"],
): boolean =>
  searchFilters.mediaIntent != null ||
  JSON.stringify(searchFilters.contentTypes) !==
    JSON.stringify(requestFilters.contentTypes) ||
  JSON.stringify(searchFilters.timeRange) !==
    JSON.stringify(requestFilters.timeRange);
