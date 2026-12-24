import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { SearchFlowContext } from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  loadRankingEvidence,
  rerankSearchResultPage,
} from "./rerank-search-page";
import {
  type TrackedPromise,
  trackPromiseSettlement,
} from "./promise-tracking";
import type { ExecutedPreparedSearchOutput } from "./execute-prepared-search";
import { hydrateRankedSearchPage } from "./hydrate-search-page";
import {
  type PreloadedChunkMatchContexts,
  preloadChunkMatchContextsForResultIds,
} from "./search-chunk-context-preload";
import type { selectSearchPageCandidates } from "./select-search-page-candidates";
import { putGoodMatchesFirst } from "./rank-by-match-evidence";
import type { SearchExecutionResult } from "./types";

/**
 * Reranks the page candidates and loads the results that the page shows. The
 * matched chunk texts load at the same time.
 */
export async function rankAndHydrateSearchPage({
  context,
  deps,
  includeSocialBacklinks,
  compactCards,
  deferChunkContexts,
  projection,
  executedSearch,
  candidates,
  goodMatchResultIds,
  followsLooseResults,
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
  projection: PreparedSearchRequest["projection"];
  executedSearch: ExecutedPreparedSearchOutput;
  candidates: Awaited<ReturnType<typeof selectSearchPageCandidates>>;
  goodMatchResultIds?: ReadonlySet<string>;
  /** The list already left the good matches, so none can follow. */
  followsLooseResults: boolean;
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
  if (executedSearch.rankingOnlyApplied && basePagedResults.length > 0) {
    if (Object.keys(resultContentIdsByResultId).length !== baseResults.length) {
      throw new Error(
        "Ranking-only search returned a candidate without a content ID",
      );
    }
  }
  if (
    executedSearch.rankingOnlyApplied &&
    basePagedResults.length > 0 &&
    !shouldDeferPageHydration
  ) {
    const hydrateBasePagePromise = (async () => {
      const pageHydrationStartedAt = Date.now();
      const hydrated = await hydrateRankedSearchPage({
        includeSocialBacklinks,
        deps,
        userId,
        compactCards:
          compactCards && input.includeChunkContext === true && !shouldRerank,
        resultIds: basePagedResults.map((result) => result.id),
        resultContentIdsByResultId,
        resultTypesByResultId,
        retrievalMode: executedSearch.retrievalDebug.retrievalMode,
        projection,
        searchParams: executedSearch.executedSearchParams,
        includeNotes: input.includeNotes,
        chunkMatches: executedSearch.chunkMatches,
        savedLibraryEntities: savedLibraryPage?.entities,
      });
      pageHydrationMs += Date.now() - pageHydrationStartedAt;
      return hydrated;
    })();
    const preloadTracked = !shouldRerank
      ? trackPromiseSettlement(
          preloadChunkMatchContextsForResultIds({
            deps,
            includeChunkContext: input.includeChunkContext,
            chunkMatches: executedSearch.chunkMatches,
            resultIds: basePagedResults
              .slice(0, requestedLimit)
              .map((result) => result.id),
          }),
        )
      : undefined;
    if (deferChunkContexts) {
      const hydratedResult = await hydrateBasePagePromise;
      hydratedPageSearch = hydratedResult;
      hydratedBasePagedResults = hydratedResult.results;
      preloadedChunkMatchContextsTracked = preloadTracked;
    } else {
      const [hydratedResult, loadedPreloadedChunkContexts] = await Promise.all([
        hydrateBasePagePromise,
        preloadTracked ? preloadTracked.promise : Promise.resolve(undefined),
      ]);
      hydratedPageSearch = hydratedResult;
      hydratedBasePagedResults = hydratedResult.results;
      preloadedChunkMatchContexts = loadedPreloadedChunkContexts;
    }
  }
  const rerankStartedAt = Date.now();
  // Ranking read no text. The reranker reads each candidate's matched title
  // and first matched text, fetched now for only the candidates it reads.
  const rerankEvidence = shouldDeferPageHydration
    ? await loadRankingEvidence({
        deps,
        resultIds: hydratedBasePagedResults
          .slice(0, rerankWindow)
          .map((result) => result.id),
        matchedChunksByResultId:
          executedSearch.rankingMatchedChunksByResultId ?? {},
      })
    : undefined;
  const reranked = await rerankSearchResultPage({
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
  // The judge knows the subject of a result, so it decides over the words of
  // the query, unless it finds nothing.
  const pageGoodMatchIds = followsLooseResults
    ? new Set<string>()
    : reranked.judgedGoodMatchIds?.length
      ? new Set(reranked.judgedGoodMatchIds)
      : goodMatchResultIds;
  const rerankedPage = {
    ...reranked,
    results: putGoodMatchesFirst(reranked.results, pageGoodMatchIds),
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
    const hydrateWinningPagePromise = (async () => {
      const pageHydrationStartedAt = Date.now();
      const hydrated = await hydrateRankedSearchPage({
        includeSocialBacklinks,
        deps,
        userId,
        compactCards: compactCards && input.includeChunkContext === true,
        resultIds: winningResultIds,
        resultContentIdsByResultId,
        resultTypesByResultId,
        retrievalMode: executedSearch.retrievalDebug.retrievalMode,
        projection,
        searchParams: executedSearch.executedSearchParams,
        includeNotes: input.includeNotes,
        chunkMatches: executedSearch.chunkMatches,
      });
      pageHydrationMs += Date.now() - pageHydrationStartedAt;
      return hydrated;
    })();
    const preloadTracked = trackPromiseSettlement(
      preloadChunkMatchContextsForResultIds({
        deps,
        includeChunkContext: input.includeChunkContext,
        chunkMatches: executedSearch.chunkMatches,
        resultIds: winningResultIds,
        existingContextsByResultId: rerankedPage.chunkMatchContextsByResultId,
      }),
    );
    if (deferChunkContexts) {
      const hydratedResult = await hydrateWinningPagePromise;
      hydratedPageSearch = hydratedResult;
      pagedResults = hydratedResult.results;
      preloadedChunkMatchContextsTracked = preloadTracked;
    } else {
      const [hydratedResult, loadedPreloadedChunkContexts] = await Promise.all([
        hydrateWinningPagePromise,
        preloadTracked.promise,
      ]);
      hydratedPageSearch = hydratedResult;
      pagedResults = hydratedResult.results;
      preloadedChunkMatchContexts = loadedPreloadedChunkContexts;
    }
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
}
