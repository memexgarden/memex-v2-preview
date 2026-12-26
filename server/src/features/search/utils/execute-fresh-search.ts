import { Effect } from "effect";
import type {
  SearchContentRawOutput,
  SearchQualityWarning,
  SearchResultEntity,
} from "@app/common/features/cloud-functions/services/types";
import type {
  SearchSessionRankedList,
  SearchSessionWriter,
} from "./search-session-store";
import type {
  SearchFlowOptions,
  SearchFlowContext,
} from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  createSearchExecutionTimingsRecorder,
  createSearchPreparationTimingsRecorder,
} from "./search-server-timing";
import { stripTranscriptPayloadsFromResults } from "./search-result-entities";
import { EMPTY_SEARCH_REMAINING_USAGE_BALANCE } from "./search-usage-balance";
import { retrieveFreshSearchCandidates } from "./retrieve-fresh-search-candidates";
import { selectSearchPageCandidates } from "./select-search-page-candidates";
import { rankAndHydrateSearchPage } from "./rank-and-hydrate-search-page";
import { publishRerankedBlock } from "./publish-reranked-block";
import {
  mergeSocialBacklinks,
  prepareSocialBacklinks,
  toReferencesByResultId,
} from "./search-page-references";
import {
  loadSearchPageChunkContexts,
  streamSearchPageChunkContexts,
} from "./search-page-chunk-contexts";
import { publishFreshSearchSession } from "./publish-fresh-search-session";
import { resolveInitialSearchPaginationMeta } from "./search-pagination-meta";
import {
  countJudgedMatches,
  hasOnlyGoodMatches,
  keepGoodMatches,
} from "./rank-by-match-evidence";
import type { MemorySearchSession, SearchFlowOutput } from "./types";

/** Searches again for a page that no stored session answers. */
export const executeFreshSearch = Effect.fnUntraced(function* (
  context: SearchFlowContext,
  options: SearchFlowOptions,
  effectiveDeps: FunctionHandlerDeps,
  session: {
    rebuildingBlock?: MemorySearchSession;
    extendingSession?: SearchSessionRankedList;
    rebuilding: boolean;
    writer?: SearchSessionWriter;
    baseline?: string;
    searchSessionListExists: boolean;
    lookupMs: number;
  },
): Effect.fn.Return<SearchFlowOutput, unknown> {
  const { searchSessionStore } = effectiveDeps.searchWorkflow;
  const {
    input,
    flowStartedAt,
    userId,
    requestedOffset,
    requestedLimit,
    shouldRerank,
    broadRerank,
    candidateBlockStart,
    candidateBlockEnd,
    rerankSessionKey,
  } = context;
  const {
    extendingSession,
    rebuilding,
    writer,
    baseline,
    searchSessionListExists,
  } = session;
  const preparationTimings = createSearchPreparationTimingsRecorder();
  const executionTimings = createSearchExecutionTimingsRecorder();
  const includeSocialBacklinks =
    !!input.query?.trim() &&
    input.includeUserLibrary !== false &&
    !input.publicToken &&
    !options.isPublicSharedSearch &&
    !options.isDemoSearch &&
    !options.isTwitterBotPreview;
  const compactCards = options.compactCards === true;
  const search = yield* retrieveFreshSearchCandidates({
    context,
    deps: effectiveDeps,
    searchSessionListExists,
    preparationTimings,
    executionTimings,
  });
  const { prepared, executedSearch, searchSessionList } = search;
  const candidates = yield* selectSearchPageCandidates({
    context,
    deps: effectiveDeps,
    compactCards,
    projection: prepared.projection,
    executedSearch,
    rankedSearch: search.rankedSearch,
    listBuiltInRequest: searchSessionList.builtInRequest,
    extendingSession,
  });
  const { baseResults, basePagedResults, savedLibraryPage } = candidates;
  const pageOffsetInBlock = requestedOffset - candidateBlockStart;
  const followsBlock = candidateBlockStart > 0;
  // A retained page can still need its texts after the first reader leaves.
  const deferredSignal =
    input.persistSearchSession === false
      ? effectiveDeps.request?.signal
      : undefined;
  const page = yield* rankAndHydrateSearchPage({
    deferredSignal,
    context,
    deps: effectiveDeps,
    includeSocialBacklinks,
    compactCards,
    deferChunkContexts: options.onDeferredChunkContexts != null,
    projection: prepared.projection,
    executedSearch,
    candidates,
    goodMatchResultIds: search.rankedSearch.goodMatchResultIds,
    followsLooseResults:
      followsBlock && !hasOnlyGoodMatches(extendingSession?.payload),
    earlierMatches: followsBlock
      ? countJudgedMatches(extendingSession?.payload)
      : { good: 0, loose: 0 },
    shouldLimitLooseResults: options.limitLooseResults === true,
    pageOffsetInBlock,
  });
  const { hydratedPageSearch, rerankedPage } = page;
  const consumedBlock =
    broadRerank &&
    pageOffsetInBlock + requestedLimit >= rerankedPage.results.length;
  const nextCandidateOffset = consumedBlock
    ? candidateBlockStart + basePagedResults.length
    : requestedOffset + Math.min(requestedLimit, basePagedResults.length);
  const rerankApplied = rerankedPage.rerankApplied;
  const searchQualityWarning: SearchQualityWarning | undefined =
    executedSearch.searchQualityWarning ??
    (rerankedPage.qualityDegraded ? "search_quality_degraded" : undefined);
  const rerankedBlock =
    rerankSessionKey &&
    writer &&
    writer.valid() &&
    !searchQualityWarning &&
    !rerankedPage.qualityDegraded &&
    // An empty first page has no later pages, and the index can still miss a
    // new page.
    (requestedOffset > 0 || basePagedResults.length > 0)
      ? publishRerankedBlock({
          context,
          searchSessionStore,
          rerankSessionKey,
          writer,
          baseline,
          extendingSession,
          rebuildingBlock: session.rebuildingBlock,
          projection: prepared.projection,
          executedSearch,
          pageCandidates: candidates,
          rerankedPage,
          goodMatchResultIds: page.goodMatchResultIds,
          searchQualityWarning,
        })
      : undefined;
  const entry = rerankedBlock?.entry ?? extendingSession?.entry;
  const rerankSessionMeta = rerankedBlock
    ? {
        searchSessionId: rerankedBlock.entry.id,
        searchSessionExpiresAt: new Date(
          rerankedBlock.entry.expiresAt,
        ).toISOString(),
      }
    : undefined;
  const pagedResultIds = new Set(page.pagedResults.map((result) => result.id));
  const referencesByResultId = toReferencesByResultId(
    hydratedPageSearch.referencesByContentEntityId,
  );
  const { pagedResults, loadBacklinks } = prepareSocialBacklinks({
    deps: effectiveDeps,
    userId,
    includeSocialBacklinks,
    projection: prepared.projection,
    results: page.pagedResults,
  });
  const responseReferencedEntities = stripTranscriptPayloadsFromResults(
    hydratedPageSearch.referencedEntities,
  );

  const pageChunkInput = {
    deps: effectiveDeps,
    includeChunkContext: input.includeChunkContext,
    executedSearch,
    chunkMatches: hydratedPageSearch.chunkMatches,
    pagedResultIds,
    rerankChunkMatchContextsByResultId:
      rerankedPage.chunkMatchContextsByResultId,
  };
  const loadChunkContexts = options.onDeferredChunkContexts
    ? Effect.succeed(
        streamSearchPageChunkContexts({
          ...pageChunkInput,
          deferredSignal,
          flowStartedAt,
          preloadedChunkMatchContextsTracked:
            page.preloadedChunkMatchContextsTracked,
          onDeferredChunkContexts: options.onDeferredChunkContexts,
        }),
      )
    : loadSearchPageChunkContexts({
        ...pageChunkInput,
        preloadedChunkMatchContexts: page.preloadedChunkMatchContexts,
      }).pipe(
        Effect.map((contexts) => ({
          ...contexts,
          deferredPageChunks: undefined,
        })),
      );
  const [chunkContexts, related] = yield* Effect.all(
    [loadChunkContexts, loadBacklinks],
    { concurrency: "unbounded" },
  );
  const {
    chunkMatchContextsByResultId,
    chunkContextsByResultId,
    deferredPageChunks,
  } = chunkContexts;
  if (related) {
    mergeSocialBacklinks({
      related,
      referencedEntities: responseReferencedEntities,
      referencesByResultId,
    });
  }
  const responseAssemblyStartedAt = Date.now();
  const pageReadyOutput: SearchContentRawOutput = {
    results: stripTranscriptPayloadsFromResults(
      pagedResults,
    ) as SearchResultEntity[],
    extraEntities: stripTranscriptPayloadsFromResults(
      hydratedPageSearch.extraEntities,
    ),
    referencesByResultId,
    referencedEntities: responseReferencedEntities,
    referencedTags: hydratedPageSearch.referencedTags,
    chunkContextsByResultId,
    chunkMatchContextsByResultId,
    rerankQualityDegraded: rerankedPage.qualityDegraded,
    meta: {
      offset: requestedOffset,
      limit: requestedLimit,
      returnedCount: pagedResults.length,
      hasMore: false,
      searchSessionReused: false,
      baseResultIds: basePagedResults
        .slice(pageOffsetInBlock, pageOffsetInBlock + requestedLimit)
        .map((result) => result.id),
      goodMatchResultIds: keepGoodMatches(
        page.goodMatchResultIds,
        pagedResults.map((result) => result.id),
      ),
      searchRewriteStatus: executedSearch.searchRewriteStatus,
      searchRewriteWarning: executedSearch.searchRewriteWarning,
      searchQualityWarning,
      rerankApplied,
      remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
      usageMicrosCharged: 0,
      ...(input.debugSearchRetrieval === true
        ? { retrievalDebug: executedSearch.retrievalDebug }
        : {}),
    },
  };
  if (executedSearch.retrievalDebug.timings) {
    executedSearch.retrievalDebug.timings.responseAssemblyMs =
      Date.now() - responseAssemblyStartedAt;
    executedSearch.retrievalDebug.timings.pageReadyMs =
      Date.now() - flowStartedAt;
    executedSearch.retrievalDebug.timings.totalMs = Date.now() - flowStartedAt;
  }
  options.onServerTimings?.({
    ...preparationTimings.read(),
    ...executionTimings.read(),
    sessionSource: rebuilding ? "rebuilt" : "none",
    sessionMs: rebuilding ? Date.now() - flowStartedAt : session.lookupMs,
    namedEntityMs: prepared.searchParams.namedEntityResolution?.durationMs,
    rerankMs: page.rerankMs,
    // Only ranking-only results are loaded after retrieval.
    hydrationMs: executedSearch.rankingOnlyApplied
      ? page.pageHydrationMs
      : undefined,
  });
  const listSession = yield* publishFreshSearchSession({
    context,
    deps: effectiveDeps,
    onSearchSessionBuild: options.onSearchSessionBuild,
    includeSocialBacklinks,
    compactCards,
    writer,
    baseline,
    searchSessionListExists,
    search,
    pagedResults,
    hasSavedLibraryPage: savedLibraryPage != null,
    pageOffsetInBlock,
    entry,
    rerankSessionPayload: rerankedBlock?.payload,
    pageReadyOutput,
    deferredPageChunks,
  });
  return {
    ...pageReadyOutput,
    meta: {
      ...pageReadyOutput.meta,
      ...resolveInitialSearchPaginationMeta({
        shouldPageRankedResults: shouldRerank,
        shouldCreateSearchSession: false,
        sessionPersistenceFailed: false,
        requestedOffset,
        requestedLimit,
        visibleBaseResultCount: basePagedResults.length,
        totalBaseResultCount: baseResults.length,
      }),
      ...rerankSessionMeta,
      ...(listSession
        ? {
            searchSessionId: listSession.id,
            searchSessionExpiresAt: new Date(
              listSession.expiresAt,
            ).toISOString(),
            hasMore:
              listSession.state.status === "building" ||
              listSession.state.payload.listComplete !== true ||
              (savedLibraryPage
                ? savedLibraryPage.hasMoreCandidates
                : pagedResults.length <
                  listSession.state.payload.baseResultIds.length),
            nextOffset: pagedResults.length,
          }
        : {}),
      ...(rebuilding && rerankSessionMeta
        ? { searchSessionRebuilt: true }
        : {}),
      ...(broadRerank
        ? {
            hasMore: consumedBlock
              ? !rerankedPage.endsList &&
                basePagedResults.length ===
                  candidateBlockEnd - candidateBlockStart
              : true,
            nextOffset: nextCandidateOffset,
          }
        : rerankedPage.endsList
          ? { hasMore: false }
          : {}),
    },
  };
});
