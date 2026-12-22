import type { PreparedSearchRequest } from "@app/common/features/search/logic";
import type { SearchFlowContext } from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { SearchRetrievalTiming } from "../logic/search-retrieval-logic";
import type { SearchFlowInput } from "./search-request-types";
import { rankedContentIdsByResultId } from "./search-result-entities";
import { prepareLexicalSearchRequest } from "./prepare-search-request";
import type { SearchSessionSnapshotPayloadV2 } from "./search-session-types";
import {
  canSearchReturnRankingOnly,
  executePreparedSearch,
} from "./execute-prepared-search";
import { prepareAndExecuteSearchWithRewriteGate } from "./search-rewrite-gate";
import { selectSavedLibraryPage } from "./hydrate-search-page";
import {
  buildSessionPayload,
  executeSessionPool,
  applyPostRetrievalRanking,
  SEARCH_SESSION_CANDIDATE_LIMIT,
  FIRST_PAGE_CANDIDATE_LIMIT,
} from "./search-session-pool";
import {
  hasSearchSessionNarrowingFilters,
  prepareSearchSessionFilters,
} from "./search-session-view";

/** Ranks the result list of a session again after the store lost it. */
export async function rebuildSearchSessionPayload({
  context,
  deps,
  searchSessionBaseInput,
  baseline,
}: {
  context: Pick<
    SearchFlowContext,
    | "input"
    | "userId"
    | "requestedLimit"
    | "searchMode"
    | "namedEntityIndexingEnabled"
    | "pageMembershipCheck"
    | "signature"
  >;
  deps: FunctionHandlerDeps;
  searchSessionBaseInput: SearchFlowInput;
  baseline: string | undefined;
}): Promise<SearchSessionSnapshotPayloadV2> {
  const {
    input,
    userId,
    requestedLimit,
    searchMode,
    namedEntityIndexingEnabled,
    pageMembershipCheck,
    signature,
  } = context;
  const firstInput = { ...input, offset: 0, limit: requestedLimit };
  const narrowed = hasSearchSessionNarrowingFilters(
    input,
    searchSessionBaseInput,
  );
  let deepWork: ReturnType<typeof executeSessionPool> | undefined;
  let firstTiming: SearchRetrievalTiming | undefined;
  const deepFrom = async (prepared: PreparedSearchRequest) => {
    const filters = narrowed
      ? await prepareSearchSessionFilters({
          input: searchSessionBaseInput,
          deps,
          userId,
        })
      : prepared.searchParams.filters;
    return executeSessionPool(
      {
        ...prepared,
        searchParams: { ...prepared.searchParams, filters },
      },
      deps,
      input,
      SEARCH_SESSION_CANDIDATE_LIMIT,
      pageMembershipCheck,
    );
  };
  const firstPool = async (prepared: PreparedSearchRequest) => {
    deepWork = deepFrom(prepared);
    void deepWork.catch(() => undefined);
    if (narrowed || !canSearchReturnRankingOnly(prepared, deps))
      return undefined;
    return {
      prepared: {
        ...prepared,
        offset: 0,
        limit: FIRST_PAGE_CANDIDATE_LIMIT,
        searchParams: {
          ...prepared.searchParams,
          offset: 0,
          limit: FIRST_PAGE_CANDIDATE_LIMIT,
        },
      },
      executionOptions: {
        includeExtraEntities: false,
        includeNotes: input.includeNotes,
        rankingOnly: true,
        rankingCandidateLimit: FIRST_PAGE_CANDIDATE_LIMIT,
        pageMembershipCheck,
        onRetrievalTiming: (value: SearchRetrievalTiming) => {
          firstTiming = value;
        },
      },
    };
  };
  const pageOptions = {
    includeExtraEntities: false,
    includeNotes: input.includeNotes,
  };
  const first =
    searchMode === "hybrid"
      ? await prepareAndExecuteSearchWithRewriteGate({
          input: firstInput,
          deps,
          namedEntityIndexingEnabled,
          executionOptions: pageOptions,
          resolveFinalSearch: firstPool,
        })
      : await (async () => {
          const prepared = await prepareLexicalSearchRequest(
            firstInput,
            deps,
            userId,
            namedEntityIndexingEnabled,
          );
          const pool = await firstPool(prepared);
          return {
            prepared,
            executedSearch: await executePreparedSearch(
              pool?.prepared ?? prepared,
              deps,
              pool?.executionOptions ?? pageOptions,
            ),
          };
        })();
  // A retrieval-first rewrite only selects its final plan after its first pass.
  const [rankedFirst, deep] = await Promise.all([
    applyPostRetrievalRanking({
      query: input.query,
      executedSearch: first.executedSearch,
    }),
    deepWork ??
      deepFrom({
        ...first.prepared,
        searchParams: {
          ...first.executedSearch.executedSearchParams,
          compiledSearchPlan: undefined,
        },
      }),
  ]);
  const initial =
    rankedFirst.results.length < requestedLimit &&
    firstTiming?.moreCandidates &&
    !narrowed
      ? deep.ranked
      : rankedFirst;
  const initialSearch =
    initial === deep.ranked ? deep.search : first.executedSearch;
  // The first page a fresh search shows now: its saved results.
  const firstPageIds = initialSearch.pageMembershipCheckApplied
    ? new Set(
        (
          await selectSavedLibraryPage({
            deps,
            userId,
            candidateIds: initial.results.map((result) => result.id),
            limit: requestedLimit,
            resultContentIdsByResultId: rankedContentIdsByResultId(
              initial.results,
            ),
            compact: true,
          })
        ).resultIds,
      )
    : undefined;
  return buildSessionPayload({
    input,
    prepared: first.prepared,
    listSearch: deep.search,
    ranked: deep.ranked,
    retrievalTiming: deep.timing,
    libraryChangeMarker: baseline,
    signature,
    firstPage: {
      executedSearch: first.executedSearch,
      results: firstPageIds
        ? initial.results.filter((result) => firstPageIds.has(result.id))
        : initial.results.slice(0, requestedLimit),
    },
  });
}
