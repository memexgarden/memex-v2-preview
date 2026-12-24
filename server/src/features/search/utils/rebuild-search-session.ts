import { Effect, Fiber } from "effect";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { SearchFlowContext } from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { rankedContentIdsByResultId } from "./search-result-entities";
import { prepareLexicalSearchRequest } from "./prepare-search-request";
import {
  canSearchReturnRankingOnly,
  executePreparedSearchEffect,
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
import type { SearchRetrievalTiming, SearchFlowInput } from "../logic/types";
import type { SearchSessionSnapshotPayloadV2 } from "./types";

/** Ranks the result list of a session again after the store lost it. */
export const rebuildSearchSessionPayload = Effect.fnUntraced(function* ({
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
}): Effect.fn.Return<SearchSessionSnapshotPayloadV2, unknown> {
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
  type SessionPool = Effect.Success<ReturnType<typeof executeSessionPool>>;
  let deepWork: Fiber.Fiber<SessionPool, unknown> | undefined;
  let firstTiming: SearchRetrievalTiming | undefined;
  const deepFrom = Effect.fnUntraced(function* (
    prepared: PreparedSearchRequest,
  ) {
    const filters = narrowed
      ? yield* prepareSearchSessionFilters({
          input: searchSessionBaseInput,
          deps,
          userId,
        })
      : prepared.searchParams.filters;
    return yield* executeSessionPool(
      {
        ...prepared,
        searchParams: { ...prepared.searchParams, filters },
      },
      deps,
      input,
      SEARCH_SESSION_CANDIDATE_LIMIT,
      pageMembershipCheck,
    );
  });
  const firstPool = Effect.fnUntraced(function* (
    prepared: PreparedSearchRequest,
  ) {
    deepWork = yield* Effect.forkChild(deepFrom(prepared));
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
  });
  const pageOptions = {
    includeExtraEntities: false,
    includeNotes: input.includeNotes,
  };
  const searchFirstPage = Effect.fnUntraced(function* () {
    if (searchMode === "hybrid") {
      return yield* prepareAndExecuteSearchWithRewriteGate({
        input: firstInput,
        deps,
        namedEntityIndexingEnabled,
        executionOptions: pageOptions,
        resolveFinalSearch: firstPool,
      });
    }
    const prepared = yield* prepareLexicalSearchRequest(
      firstInput,
      deps,
      userId,
      namedEntityIndexingEnabled,
    );
    const pool = yield* firstPool(prepared);
    const executedSearch = yield* executePreparedSearchEffect(
      pool?.prepared ?? prepared,
      deps,
      pool?.executionOptions ?? pageOptions,
    );
    return { prepared, executedSearch };
  });
  const first = yield* searchFirstPage();
  // A retrieval-first rewrite only selects its final plan after its first pass.
  const [rankedFirst, deep] = yield* Effect.all(
    [
      applyPostRetrievalRanking({
        query: input.query,
        executedSearch: first.executedSearch,
      }),
      deepWork
        ? Fiber.join(deepWork)
        : deepFrom({
            ...first.prepared,
            searchParams: {
              ...first.executedSearch.executedSearchParams,
              compiledSearchPlan: undefined,
            },
          }),
    ],
    { concurrency: "unbounded" },
  );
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
        (yield* selectSavedLibraryPage({
          deps,
          userId,
          candidateIds: initial.results.map((result) => result.id),
          limit: requestedLimit,
          resultContentIdsByResultId: rankedContentIdsByResultId(
            initial.results,
          ),
          compact: true,
        })).resultIds,
      )
    : undefined;
  return yield* buildSessionPayload({
    input,
    prepared: first.prepared,
    listSearch: deep.search,
    ranked: deep.ranked,
    retrievalTiming: deep.timing,
    libraryChangeMarker: baseline,
    signature,
    firstPage: {
      executedSearch: first.executedSearch,
      goodMatchResultIds: initial.goodMatchResultIds,
      results: firstPageIds
        ? initial.results.filter((result) => firstPageIds.has(result.id))
        : initial.results.slice(0, requestedLimit),
    },
  });
});
