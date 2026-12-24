import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { SearchFlowContext } from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  createSearchExecutionTimingsRecorder,
  createSearchPreparationTimingsRecorder,
} from "./search-server-timing";
import { prepareLexicalSearchRequest } from "./prepare-search-request";
import {
  canSearchReturnRankingOnly,
  executePreparedSearch,
} from "./execute-prepared-search";
import { prepareAndExecuteSearchWithRewriteGate } from "./search-rewrite-gate";
import {
  applyPostRetrievalRanking,
  SEARCH_SESSION_CANDIDATE_LIMIT,
  FIRST_PAGE_CANDIDATE_LIMIT,
} from "./search-session-pool";
import {
  hasSearchSessionNarrowingFilters,
  prepareSearchSessionFilters,
  hasQueryDerivedSearchFilters,
} from "./search-session-view";
import type { SearchRetrievalTiming, SearchContentInput } from "../logic/types";

// The reranker reads one block of candidates. A good match far down the
// retrieval order can only enter that block when the ranking reaches it.
const RERANK_POOL_LIMIT = 256;

/**
 * Retrieves and ranks the candidates of a request that no session answers.
 * When the request can start the result list of its query, the search returns
 * the ranking that this list starts from.
 */
export async function retrieveFreshSearchCandidates({
  context,
  deps,
  searchSessionListExists,
  preparationTimings,
  executionTimings,
}: {
  context: Pick<
    SearchFlowContext,
    | "input"
    | "userId"
    | "requestedOffset"
    | "requestedLimit"
    | "searchMode"
    | "namedEntityIndexingEnabled"
    | "shouldRerank"
    | "pageMembershipCheck"
    | "shouldUseLightweightRerankCandidates"
    | "candidateBlockEnd"
    | "searchSessionBaseInput"
  >;
  deps: FunctionHandlerDeps;
  searchSessionListExists: boolean;
  preparationTimings: ReturnType<typeof createSearchPreparationTimingsRecorder>;
  executionTimings: ReturnType<typeof createSearchExecutionTimingsRecorder>;
}) {
  const {
    input,
    userId,
    requestedOffset,
    requestedLimit,
    searchMode,
    namedEntityIndexingEnabled,
    shouldRerank,
    pageMembershipCheck,
    shouldUseLightweightRerankCandidates,
    candidateBlockEnd,
    searchSessionBaseInput,
  } = context;
  const searchInput: SearchContentInput = {
    ...input,
    offset: shouldRerank ? 0 : requestedOffset,
    limit: shouldRerank ? candidateBlockEnd : requestedLimit,
  };

  const firstPagePool =
    requestedLimit <= FIRST_PAGE_CANDIDATE_LIMIT
      ? FIRST_PAGE_CANDIDATE_LIMIT
      : SEARCH_SESSION_CANDIDATE_LIMIT;
  const searchSessionList: {
    builtInRequest: boolean;
    retrievalTiming?: SearchRetrievalTiming;
  } = { builtInRequest: false };
  const resolveSearchSessionListSearch = async (
    candidate: PreparedSearchRequest,
  ) => {
    if (
      !searchSessionBaseInput ||
      searchSessionListExists ||
      requestedOffset !== 0 ||
      hasSearchSessionNarrowingFilters(input, searchSessionBaseInput) ||
      !canSearchReturnRankingOnly(candidate, deps)
    ) {
      return undefined;
    }
    const requestFilters = await prepareSearchSessionFilters({
      input,
      deps,
      userId,
    });
    if (
      hasQueryDerivedSearchFilters(
        candidate.searchParams.filters,
        requestFilters,
      )
    ) {
      return undefined;
    }
    searchSessionList.builtInRequest = true;
    return {
      prepared: {
        ...candidate,
        offset: 0,
        limit: firstPagePool,
        searchParams: {
          ...candidate.searchParams,
          offset: 0,
          limit: firstPagePool,
        },
      },
      executionOptions: {
        includeExtraEntities: false,
        includeNotes: input.includeNotes,
        rankingOnly: true,
        rankingCandidateLimit: firstPagePool,
        pageMembershipCheck,
        onRetrievalTiming: (timing: SearchRetrievalTiming) => {
          searchSessionList.retrievalTiming = timing;
        },
        onExecutionTimings: executionTimings.record,
      },
    };
  };

  let prepared: PreparedSearchRequest;
  let executedSearch: Awaited<ReturnType<typeof executePreparedSearch>>;
  if (searchMode === "lexical") {
    const preparationStartedAt = Date.now();
    prepared = await prepareLexicalSearchRequest(
      searchInput,
      deps,
      userId,
      namedEntityIndexingEnabled,
    );
    preparationTimings.record({
      preparationMs: Date.now() - preparationStartedAt,
    });
    const listSearch = await resolveSearchSessionListSearch(prepared);
    if (listSearch) {
      prepared = listSearch.prepared;
    }
    executedSearch = await executePreparedSearch(
      prepared,
      deps,
      listSearch?.executionOptions ?? {
        includeExtraEntities: false,
        includeNotes: input.includeNotes,
        rankingOnly: shouldUseLightweightRerankCandidates,
        onExecutionTimings: executionTimings.record,
      },
    );
  } else {
    const gatedSearch = await prepareAndExecuteSearchWithRewriteGate({
      input: searchInput,
      deps,
      namedEntityIndexingEnabled,
      onPreparationTimings: preparationTimings.record,
      executionOptions: {
        includeExtraEntities: false,
        includeNotes: input.includeNotes,
        rankingOnly: shouldUseLightweightRerankCandidates,
        rankingPoolLimit: RERANK_POOL_LIMIT,
        onExecutionTimings: executionTimings.record,
      },
      resolveFinalSearch: resolveSearchSessionListSearch,
    });
    prepared = gatedSearch.prepared;
    executedSearch = gatedSearch.executedSearch;
  }
  if (searchSessionList.builtInRequest && !executedSearch.rankingOnlyApplied) {
    throw new Error("The search session list search returned no ranking");
  }
  let rankedSearch = await applyPostRetrievalRanking({
    query: input.query,
    sortBy: input.sortBy,
    executedSearch,
  });
  let deferDeepList =
    searchSessionList.builtInRequest &&
    firstPagePool < SEARCH_SESSION_CANDIDATE_LIMIT &&
    (searchSessionList.retrievalTiming?.moreCandidates === true ||
      (searchSessionList.retrievalTiming?.results ?? 0) >= firstPagePool);
  if (deferDeepList && rankedSearch.results.length < requestedLimit) {
    executedSearch = await executePreparedSearch(
      {
        ...prepared,
        limit: SEARCH_SESSION_CANDIDATE_LIMIT,
        searchParams: {
          ...executedSearch.executedSearchParams,
          compiledSearchPlan: undefined,
          limit: SEARCH_SESSION_CANDIDATE_LIMIT,
        },
      },
      deps,
      {
        rankingOnly: true,
        rankingCandidateLimit: SEARCH_SESSION_CANDIDATE_LIMIT,
        pageMembershipCheck,
        includeExtraEntities: false,
        includeNotes: input.includeNotes,
        onRetrievalTiming: (timing) => {
          searchSessionList.retrievalTiming = timing;
        },
        onExecutionTimings: executionTimings.record,
      },
    );
    rankedSearch = await applyPostRetrievalRanking({
      query: input.query,
      sortBy: input.sortBy,
      executedSearch,
    });
    deferDeepList = false;
  }
  return {
    prepared,
    executedSearch,
    rankedSearch,
    searchSessionList,
    deferDeepList,
  };
}
