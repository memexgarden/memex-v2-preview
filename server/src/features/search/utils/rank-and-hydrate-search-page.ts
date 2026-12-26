import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { SearchFlowContext } from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  loadRankingEvidence,
  rerankSearchResultPageEffect,
} from "./rerank-search-page";
import {
  type TrackedPromise,
  trackPromiseSettlement,
} from "./promise-tracking";
import type { ExecutedPreparedSearchOutput } from "./execute-prepared-search";
import { hydrateRankedSearchPageEffect } from "./hydrate-search-page";
import {
  type PreloadedChunkMatchContexts,
  preloadChunkMatchContextsForResultIds,
} from "./search-chunk-context-preload";
import type { selectSearchPageCandidates } from "./select-search-page-candidates";
import {
  limitLooseResults,
  type MatchCounts,
  putGoodMatchesFirst,
} from "./rank-by-match-evidence";
import type { SearchExecutionResult } from "./types";

/**
 * Reranks the page candidates and loads the results that the page shows. The
 * matched chunk texts load at the same time.
 */
export const rankAndHydrateSearchPage = Effect.fnUntraced(function* ({
  context,
  deps,
  includeSocialBacklinks,
  compactCards,
  deferChunkContexts,
  deferredSignal,
  projection,
  executedSearch,
  candidates,
  goodMatchResultIds,
  followsLooseResults,
  earlierMatches,
  shouldLimitLooseResults,
  pageOffsetInBlock,
}: {
  context: Pick<
    SearchFlowContext,
    | "input"
    | "userId"
    | "requestedLimit"
    | "rerankWindow"
    | "shouldRerank"
    | "broadRerank"
    | "shouldUseLightweightRerankCandidates"
  >;
  deps: FunctionHandlerDeps;
  includeSocialBacklinks: boolean;
  compactCards: boolean;
  /** The caller can take chunk texts after the page, so do not wait for them. */
  deferChunkContexts: boolean;
  deferredSignal?: AbortSignal;
  projection: PreparedSearchRequest["projection"];
  executedSearch: ExecutedPreparedSearchOutput;
  candidates: Effect.Success<ReturnType<typeof selectSearchPageCandidates>>;
  goodMatchResultIds?: ReadonlySet<string>;
  /** The list already left the good matches, so none can follow. */
  followsLooseResults: boolean;
  /** The counts of the earlier blocks, when the judge grouped them all. */
  earlierMatches: MatchCounts | undefined;
  shouldLimitLooseResults: boolean;
  pageOffsetInBlock: number;
}) {
  const {
    input,
    userId,
    requestedLimit,
    rerankWindow,
    shouldRerank,
    broadRerank,
    shouldUseLightweightRerankCandidates,
  } = context;
  const {
    baseResults,
    basePagedResults,
    resultContentIdsByResultId,
    resultTypesByResultId,
    savedLibraryPage,
    savedLibraryPageMs,
  } = candidates;
  let hydratedPageSearch: SearchExecutionResult = executedSearch;
  let hydratedBasePagedResults = basePagedResults;
  const shouldDeferPageHydration =
    shouldUseLightweightRerankCandidates && executedSearch.rankingOnlyApplied;
  // The membership check is the page's saved-entity lookup.
  let pageHydrationMs = savedLibraryPageMs;
  let preloadedChunkMatchContexts: PreloadedChunkMatchContexts | undefined;
  let preloadedChunkMatchContextsTracked:
    TrackedPromise<PreloadedChunkMatchContexts | undefined> | undefined;
  const loadPage = Effect.fnUntraced(function* (page: {
    resultIds: string[];
    compactCards: boolean;
    savedLibraryEntities?: ContentEntity[];
    preload: Effect.Effect<PreloadedChunkMatchContexts | undefined> | undefined;
  }) {
    const pageHydrationStartedAt = Date.now();
    const hydrate = hydrateRankedSearchPageEffect({
      includeSocialBacklinks,
      deps,
      userId,
      compactCards:
        page.compactCards && compactCards && input.includeChunkContext === true,
      resultIds: page.resultIds,
      resultContentIdsByResultId,
      resultTypesByResultId,
      retrievalMode: executedSearch.retrievalDebug.retrievalMode,
      projection,
      searchParams: executedSearch.executedSearchParams,
      includeNotes: input.includeNotes,
      chunkMatches: executedSearch.chunkMatches,
      savedLibraryEntities: page.savedLibraryEntities,
    }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          pageHydrationMs += Date.now() - pageHydrationStartedAt;
        }),
      ),
    );
    if (deferChunkContexts) {
      const tracked =
        page.preload &&
        trackPromiseSettlement(
          runBoundaryEffect(page.preload, { signal: deferredSignal }),
        );
      hydratedPageSearch = yield* hydrate;
      preloadedChunkMatchContextsTracked = tracked;
    } else {
      [hydratedPageSearch, preloadedChunkMatchContexts] = yield* Effect.all(
        [hydrate, page.preload ?? Effect.succeed(undefined)],
        { concurrency: "unbounded" },
      );
    }
    return hydratedPageSearch.results;
  });
  if (executedSearch.rankingOnlyApplied && basePagedResults.length > 0) {
    if (Object.keys(resultContentIdsByResultId).length !== baseResults.length) {
      return yield* Effect.fail(
        new Error(
          "Ranking-only search returned a candidate without a content ID",
        ),
      );
    }
  }
  if (
    executedSearch.rankingOnlyApplied &&
    basePagedResults.length > 0 &&
    !shouldDeferPageHydration
  ) {
    hydratedBasePagedResults = yield* loadPage({
      resultIds: basePagedResults.map((result) => result.id),
      compactCards: !shouldRerank,
      savedLibraryEntities: savedLibraryPage?.entities,
      preload: shouldRerank
        ? undefined
        : preloadChunkMatchContextsForResultIds({
            deps,
            includeChunkContext: input.includeChunkContext,
            chunkMatches: executedSearch.chunkMatches,
            resultIds: basePagedResults
              .slice(0, requestedLimit)
              .map((result) => result.id),
          }),
    });
  }
  const rerankStartedAt = Date.now();
  // Ranking returned no text. The reranker reads each candidate's matched title
  // and first matched text, fetched now for only the candidates it reads.
  const rerankEvidence = shouldDeferPageHydration
    ? yield* loadRankingEvidence({
        deps,
        resultIds: hydratedBasePagedResults
          .slice(0, rerankWindow)
          .map((result) => result.id),
        matchedChunksByResultId:
          executedSearch.rankingMatchedChunksByResultId ?? {},
      })
    : undefined;
  const reranked = yield* rerankSearchResultPageEffect({
    deps,
    query: input.query,
    shouldRerank,
    shouldFindGoodMatches: !followsLooseResults,
    rerankWindow,
    rerankProfile: input.rerankProfile,
    results: rerankEvidence
      ? hydratedBasePagedResults.map((result) => {
          const title = rerankEvidence.titleByResultId[result.id];
          return title ? { ...result, title } : result;
        })
      : hydratedBasePagedResults,
    chunkMatches: hydratedPageSearch.chunkMatches,
    candidateTextByResultId: rerankEvidence?.textByResultId,
    resultScores: executedSearch.retrievalDebug.resultScores,
    retrievalQuery: executedSearch.executedSearchParams,
  });
  // The judge knows the subject of a result, so its answer replaces the words of
  // the query. Without its answer, the page has no groups.
  const pageGoodMatchIds = followsLooseResults
    ? new Set<string>()
    : reranked.judgeFailed
      ? undefined
      : reranked.judgedGoodMatchIds
        ? new Set(reranked.judgedGoodMatchIds)
        : goodMatchResultIds;
  const orderedResults = putGoodMatchesFirst(
    reranked.results,
    pageGoodMatchIds,
  );
  // A block after a loose result is not judged, because it is loose as a whole.
  const isJudged =
    earlierMatches != null &&
    (followsLooseResults || reranked.judgedGoodMatchIds != null);
  const rerankedPage = {
    ...reranked,
    isJudged,
    ...(shouldLimitLooseResults && isJudged && pageGoodMatchIds
      ? limitLooseResults({
          results: orderedResults,
          goodMatchResultIds: pageGoodMatchIds,
          earlier: earlierMatches,
        })
      : { results: orderedResults, endsList: false }),
  };
  const rerankDurationMs = Date.now() - rerankStartedAt;
  const rerankMs =
    rerankedPage.rerankApplied || rerankedPage.qualityDegraded
      ? rerankDurationMs
      : undefined;
  if (executedSearch.retrievalDebug.timings) {
    executedSearch.retrievalDebug.timings.rerankMs = rerankDurationMs;
  }
  let pagedResults = broadRerank
    ? rerankedPage.results.slice(
        pageOffsetInBlock,
        pageOffsetInBlock + requestedLimit,
      )
    : rerankedPage.results.slice(0, requestedLimit);
  if (shouldDeferPageHydration && pagedResults.length > 0) {
    const winningResultIds = pagedResults.map((result) => result.id);
    pagedResults = yield* loadPage({
      resultIds: winningResultIds,
      compactCards: true,
      preload: preloadChunkMatchContextsForResultIds({
        deps,
        includeChunkContext: input.includeChunkContext,
        chunkMatches: executedSearch.chunkMatches,
        resultIds: winningResultIds,
        existingContextsByResultId: rerankedPage.chunkMatchContextsByResultId,
      }),
    });
  }
  if (executedSearch.retrievalDebug.timings) {
    executedSearch.retrievalDebug.timings.pageHydrationMs = pageHydrationMs;
  }
  return {
    hydratedPageSearch,
    rerankedPage,
    goodMatchResultIds: pageGoodMatchIds,
    pagedResults,
    pageHydrationMs,
    rerankMs,
    preloadedChunkMatchContexts,
    preloadedChunkMatchContextsTracked,
  };
});
