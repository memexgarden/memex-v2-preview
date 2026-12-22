import {
  mergeContentEntityReferences,
  type ContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  buildSearchMeta,
  normalizeSearchError,
  type PreparedSearchRequest,
} from "@app/common/features/search/logic";
import { isPersistedContentEntityType } from "@app/common/features/page-interactions/content-entity-types";
import type {
  ReferencesByResultId,
  SearchChunkMatchContextsByResultId,
  SearchContentRawOutput,
  SearchQualityWarning,
  SearchResultEntity,
} from "@app/common/features/cloud-functions/services/types";
import type {
  MemorySearchSession,
  SearchSessionRankedList,
  SearchSessionStore,
} from "./search-session-store";
import {
  prepareSearchFlow as runPrepareSearchFlow,
  type SearchFlowOptions,
} from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { normalizeHashInput } from "./search-query-embedding-cache";
import {
  createSearchExecutionTimingsRecorder,
  createSearchPreparationTimingsRecorder,
  type SearchServerPhaseTimings,
} from "./search-server-timing";
import type { SearchRetrievalTiming } from "../logic/search-retrieval-logic";
import type { SearchExecutionResult } from "./search-execution-types";
import type {
  SearchContentInput,
  SearchContentResult,
  SearchFlowInput,
} from "./search-request-types";
import {
  getContentEntityValue,
  stripTranscriptPayloadsFromResults,
  compactCachedSessionEntity,
  rankedContentIdsByResultId,
  usesCompactPageEntities,
  collectSocialTarget,
} from "./search-result-entities";
import {
  applySearchRankingExperimentConfig,
  getSearchRetrievalConfiguration,
} from "./search-configuration";
import {
  loadRankingEvidence,
  rerankSearchResultPage,
} from "./rerank-search-page";
import { EMPTY_SEARCH_REMAINING_USAGE_BALANCE } from "./search-usage-balance";
import {
  type TrackedPromise,
  trackPromiseSettlement,
} from "./promise-tracking";
import { resolveNamedEntitySearchAccess } from "./named-entity-search";
import { prepareLexicalSearchRequest } from "./prepare-search-request";
import { buildSearchSessionRequestHash } from "./search-session-request-hash";
import {
  type HydratedPageEntry,
  SEARCH_SESSION_PAYLOAD_V2,
  type SearchSessionSnapshotPayloadV2,
  type DeferredSearchChunkContexts,
} from "./search-session-types";
import {
  canSearchReturnRankingOnly,
  executePreparedSearch,
} from "./execute-prepared-search";
import { prepareAndExecuteSearchWithRewriteGate } from "./search-rewrite-gate";
import {
  selectSavedLibraryPage,
  hydrateRankedSearchPage,
} from "./hydrate-search-page";
import {
  getPrimaryChunkContextsByResultId,
  resolveRequestedSearchProjection,
  sessionPageKey,
  scheduleNextPage,
  outputFromSession,
} from "./search-session-pages";
import {
  buildSessionPayload,
  executeSessionPool,
  applyPostRetrievalRanking,
} from "./search-session-pool";
import {
  hasSearchSessionNarrowingFilters,
  prepareSearchSessionFilters,
  sessionView,
  hasQueryDerivedSearchFilters,
} from "./search-session-view";

// The most chunks per retrieval channel the list is ranked from, and with
// that the most results it can hold. A query with more matches has an
// incomplete list, and requests past its end run fresh searches.
const SEARCH_SESSION_CANDIDATE_LIMIT = 1000;
const FIRST_PAGE_CANDIDATE_LIMIT = 512;
const SESSION_BUILD_WAIT_MS = 12_000;

async function awaitSessionBuild(
  entry: MemorySearchSession,
  signal: AbortSignal,
) {
  if (entry.state.status === "ready") return entry.state.payload;
  signal.throwIfAborted();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    timeout = setTimeout(
      () =>
        reject(
          new Error(
            "Search results are still being prepared. Try loading this page again.",
          ),
        ),
      SESSION_BUILD_WAIT_MS,
    );
  });
  try {
    return await Promise.race([entry.state.promise, interrupted]);
  } finally {
    clearTimeout(timeout);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export { normalizeSearchError };

export const resolveInitialSearchPaginationMeta = (params: {
  shouldPageRankedResults: boolean;
  shouldCreateSearchSession: boolean;
  sessionPersistenceFailed: boolean;
  searchSessionId?: string;
  searchSessionExpiresAt?: string;
  requestedOffset: number;
  requestedLimit: number;
  visibleBaseResultCount: number;
  totalBaseResultCount: number;
}): Pick<
  SearchContentRawOutput["meta"],
  | "hasMore"
  | "nextOffset"
  | "searchSessionId"
  | "searchSessionExpiresAt"
  | "searchPaginationWarning"
> => {
  const hasUndisplayedResults =
    params.requestedOffset + params.visibleBaseResultCount <
    params.totalBaseResultCount;
  const hasFullPage = params.visibleBaseResultCount >= params.requestedLimit;
  const hasSessionBackedPaging =
    !params.shouldCreateSearchSession ||
    (params.searchSessionId != null && !params.sessionPersistenceFailed);

  return {
    hasMore: params.shouldCreateSearchSession
      ? params.shouldPageRankedResults &&
        hasSessionBackedPaging &&
        hasUndisplayedResults
      : hasFullPage,
    ...(!params.sessionPersistenceFailed
      ? {
          nextOffset: params.requestedOffset + params.visibleBaseResultCount,
          searchSessionId: params.searchSessionId,
          searchSessionExpiresAt: params.searchSessionExpiresAt,
        }
      : {}),
    ...(params.sessionPersistenceFailed && hasUndisplayedResults
      ? {
          searchPaginationWarning: "search_pagination_unavailable" as const,
        }
      : {}),
  };
};

type SearchFlowOutput = SearchContentRawOutput & {
  meta: SearchContentRawOutput["meta"] & { searchSessionRebuilt?: boolean };
};
export type SharedSearchExecution = {
  output: SearchFlowOutput;
  afterResponse?: () => Promise<void>;
  chunks?: Promise<DeferredSearchChunkContexts>;
  timings?: SearchServerPhaseTimings;
};

const prepareSearchFlow = (
  input: SearchFlowInput,
  deps: FunctionHandlerDeps,
  options: SearchFlowOptions = {},
) =>
  runPrepareSearchFlow(input, deps, options, {
    getSearchRetrievalConfiguration,
    applySearchRankingExperimentConfig,
    resolveNamedEntitySearchAccess,
    buildSearchSessionRequestHash,
  });

type SearchFlowContext = Awaited<ReturnType<typeof prepareSearchFlow>>;

export async function runSearchFlow(
  input: SearchFlowInput,
  deps: FunctionHandlerDeps,
  options: SearchFlowOptions = {},
): Promise<SearchFlowOutput> {
  const { searchSessionStore } = deps.searchWorkflow;
  const context = await prepareSearchFlow(input, deps, options);
  if (context.listener.configured && !context.listener.isHealthy()) {
    context.key = undefined;
    context.searchSessionBaseInput = undefined;
    context.rerankSessionKey = undefined;
  }
  const { key, userId, requestedOffset, effectiveDeps } = context;
  // A new query makes the previous query's result-list build obsolete.
  if (key && requestedOffset === 0)
    searchSessionStore.cancelOtherListBuild(userId, key);
  const execute = async (
    options: SearchFlowOptions,
    effectiveDeps: FunctionHandlerDeps,
  ) => {
    if (context.listener.configured && !context.listener.isHealthy()) {
      return executeSearchFlow(
        {
          ...context,
          key: undefined,
          rerankSessionKey: undefined,
          searchSessionBaseInput: undefined,
        },
        options,
        effectiveDeps,
      );
    }
    const writer = key
      ? searchSessionStore.beginWrite(userId, effectiveDeps.request.signal)
      : undefined;
    try {
      return await executeSearchFlow(context, options, effectiveDeps, writer);
    } finally {
      writer?.finish();
    }
  };
  if (!key || requestedOffset !== 0) return execute(options, effectiveDeps);
  const { searchRequestId: _traceId, ...requestInput } =
    input as SearchFlowInput & { searchRequestId?: string };
  const requestKey = normalizeHashInput([
    key,
    requestInput,
    !!options.compactCards,
    !!options.onDeferredChunkContexts,
    !!options.onSearchSessionBuild,
  ]);
  const shared = await searchSessionStore.coalesce(
    userId,
    requestKey,
    deps.request.signal,
    async (signal) => {
      const effects: Omit<SharedSearchExecution, "output"> = {};
      const output = await execute(
        {
          ...options,
          onServerTimings: (timings) => {
            effects.timings = timings;
          },
          onDeferredChunkContexts:
            options.onDeferredChunkContexts &&
            ((chunks) => {
              effects.chunks = chunks;
            }),
          onSearchSessionBuild:
            options.onSearchSessionBuild &&
            ((build) => {
              let task: Promise<void> | undefined;
              effects.afterResponse = () => (task ??= build());
            }),
        },
        {
          ...effectiveDeps,
          request: new Request(deps.request.url, {
            method: deps.request.method,
            headers: deps.request.headers,
            signal,
          }),
        },
      );
      return { output, ...effects };
    },
  );
  if (shared.afterResponse)
    options.onSearchSessionBuild?.(shared.afterResponse);
  if (shared.chunks) options.onDeferredChunkContexts?.(shared.chunks);
  if (shared.timings) options.onServerTimings?.(shared.timings);
  return shared.output;
}

type SessionWriter = ReturnType<SearchSessionStore["beginWrite"]>;
async function executeSearchFlow(
  context: SearchFlowContext,
  options: SearchFlowOptions,
  effectiveDeps: FunctionHandlerDeps,
  writer?: SessionWriter,
) {
  const { searchSessionStore } = effectiveDeps.searchWorkflow;
  const {
    input,
    key,
    listener,
    userId,
    requestedLimit,
    requestedOffset,
    flowStartedAt,
    candidateBlockStart,
    blockWidth,
    rerankSessionKey,
    searchSessionBaseInput,
    signature,
    searchMode,
    namedEntityIndexingEnabled,
    pageMembershipCheck,
  } = context;
  const compactCards = options.compactCards === true;
  let entry =
    key && input.reuseSearchSession !== false
      ? input.searchSessionId
        ? searchSessionStore.get(userId, input.searchSessionId, key)
        : searchSessionStore.findLatest(userId, key)
      : undefined;
  let session: SearchSessionRankedList | undefined;
  if (entry) {
    const payload = await awaitSessionBuild(
      entry,
      effectiveDeps.request.signal,
    );
    if (!listener.configured) {
      const marker =
        await effectiveDeps.storage.search.getUserLibraryChangeMarker(userId);
      searchSessionStore.observeLibraryMarker(userId, marker);
    }
    if (
      (!listener.configured &&
        payload.libraryChangeMarker !==
          searchSessionStore.libraryMarker(userId)) ||
      !searchSessionStore.isCurrent(entry)
    ) {
      searchSessionStore.delete(entry);
      entry = undefined;
    } else {
      session = { entry, payload };
    }
  }
  const rankedSession = rerankSessionKey ? session : undefined;
  const searchSessionListExists = session != null;
  const rebuilding = Boolean(
    key &&
    !session &&
    input.searchSessionId &&
    requestedOffset > 0 &&
    input.reuseSearchSession !== false,
  );
  const reportSession = (source: "rebuilt" | "memory") =>
    options.onServerTimings?.({
      sessionSource: source,
      sessionMs: Date.now() - flowStartedAt,
    });
  const outputFromRankedBlock = async (session: SearchSessionRankedList) => {
    const payload =
      candidateBlockStart === session.payload.rerankedBlock?.start
        ? session.payload
        : session.payload.followingBlocks?.[candidateBlockStart];
    const block = payload?.rerankedBlock;
    if (!payload || !block) return undefined;
    const localOffset = requestedOffset - candidateBlockStart;
    const output = await outputFromSession({
      input,
      deps: effectiveDeps,
      session: { ...session, payload },
      ids: payload.baseResultIds,
      offset: localOffset,
      limit: requestedLimit,
      compactCards,
      onBuild: options.onSearchSessionBuild,
    });
    const consumed =
      localOffset + requestedLimit >= payload.baseResultIds.length;
    return {
      ...output,
      meta: {
        ...output.meta,
        offset: requestedOffset,
        rerankApplied: block.rerankApplied,
        baseResultIds: block.candidateIds.slice(
          localOffset,
          localOffset + requestedLimit,
        ),
        hasMore: !consumed || block.candidateIds.length === blockWidth,
        nextOffset: consumed
          ? candidateBlockStart + block.candidateIds.length
          : requestedOffset + requestedLimit,
      },
    };
  };
  if (rankedSession) {
    const version = rankedSession.entry.filteredViews;
    const output = await outputFromRankedBlock(rankedSession);
    if (
      output &&
      writer?.valid() &&
      version === rankedSession.entry.filteredViews
    ) {
      reportSession("memory");
      return output;
    }
  }
  const extendingSession =
    rankedSession?.payload.nextBlockStart === candidateBlockStart
      ? rankedSession
      : undefined;
  const outputFromList = async (list: SearchSessionRankedList) => {
    if (!searchSessionBaseInput) return;
    const view = await sessionView({
      input,
      baseInput: searchSessionBaseInput,
      deps: effectiveDeps,
      userId,
      session: list,
      signature,
      memoize: listener.isHealthy(),
    });
    if (
      !list.payload.listComplete &&
      (requestedOffset === 0 || view.eligibleContentIds
        ? view.ids.length < requestedOffset + requestedLimit
        : requestedOffset >= view.ids.length)
    )
      return;
    return outputFromSession({
      input,
      deps: effectiveDeps,
      session: list,
      ids: view.ids,
      offset: requestedOffset,
      limit: requestedLimit,
      compactCards,
      onBuild: options.onSearchSessionBuild,
    });
  };
  if (session && searchSessionBaseInput) {
    const version = session.entry.filteredViews;
    const output = await outputFromList(session);
    if (output && writer?.valid() && version === session.entry.filteredViews) {
      reportSession("memory");
      return output;
    }
  }
  const baseline = listener.configured
    ? undefined
    : searchSessionStore.libraryMarker(userId);
  let rebuiltEntry: MemorySearchSession | undefined;
  if (
    rebuilding &&
    key &&
    searchSessionBaseInput &&
    input.searchSessionId &&
    writer?.valid()
  ) {
    const rebuild = async () => {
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
              deps: effectiveDeps,
              userId,
            })
          : prepared.searchParams.filters;
        return executeSessionPool(
          {
            ...prepared,
            searchParams: { ...prepared.searchParams, filters },
          },
          effectiveDeps,
          input,
          SEARCH_SESSION_CANDIDATE_LIMIT,
          pageMembershipCheck,
        );
      };
      const firstPool = async (prepared: PreparedSearchRequest) => {
        deepWork = deepFrom(prepared);
        void deepWork.catch(() => undefined);
        if (narrowed || !canSearchReturnRankingOnly(prepared, effectiveDeps))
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
              deps: effectiveDeps,
              namedEntityIndexingEnabled,
              executionOptions: pageOptions,
              resolveFinalSearch: firstPool,
            })
          : await (async () => {
              const prepared = await prepareLexicalSearchRequest(
                firstInput,
                effectiveDeps,
                userId,
                namedEntityIndexingEnabled,
              );
              const pool = await firstPool(prepared);
              return {
                prepared,
                executedSearch: await executePreparedSearch(
                  pool?.prepared ?? prepared,
                  effectiveDeps,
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
                deps: effectiveDeps,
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
    };
    const promise = rebuild();
    const building = searchSessionStore.put(
      userId,
      key,
      { status: "building", promise },
      input.searchSessionId,
    );
    try {
      const payload = await promise;
      building.state = { status: "ready", payload };
      rebuiltEntry = building;
      searchSessionStore.resize(building);
      const output = await outputFromList({ entry: building, payload });
      if (output && writer.valid()) {
        reportSession("rebuilt");
        return {
          ...output,
          meta: {
            ...output.meta,
            searchSessionRebuilt: true,
            searchSessionReused: false,
          },
        };
      }
    } catch (error) {
      searchSessionStore.delete(building);
      effectiveDeps.services.backendSentry.captureException(error, {
        context: "search:session-rebuild",
      });
      throw error;
    }
  }
  let rebuildingBlock: MemorySearchSession | undefined;
  const fresh = () =>
    executeFreshSearch(context, options, effectiveDeps, {
      rebuildingBlock,
      extendingSession,
      rebuilding,
      writer,
      baseline,
      searchSessionListExists,
      lookupMs: Date.now() - flowStartedAt,
    });
  if (
    rebuilding &&
    rerankSessionKey &&
    input.searchSessionId &&
    writer?.valid()
  ) {
    // Publish the requested handle before starting retrieval so concurrent
    // offsets within this block share its ranking and slice independently.
    const work = Promise.resolve().then(fresh);
    const promise = work.then(() => {
      if (rebuildingBlock?.state.status === "ready")
        return rebuildingBlock.state.payload;
      throw new Error("The rebuilt search block could not be retained");
    });
    rebuildingBlock = searchSessionStore.put(
      userId,
      rerankSessionKey,
      { status: "building", promise },
      input.searchSessionId,
    );
    const building = rebuildingBlock;
    void promise.catch((error: unknown) => {
      searchSessionStore.delete(building);
      effectiveDeps.services.backendSentry.captureException(error, {
        context: "search:session-block-rebuild",
      });
    });
    return work;
  }
  if (!extendingSession) {
    const output = await fresh();
    if (rebuiltEntry && writer?.valid()) {
      // The requested offset lies beyond the retained candidate pool.
      // Preserve the rebuilt handle while serving that page via retrieval.
      return {
        ...output,
        meta: {
          ...output.meta,
          searchSessionRebuilt: true,
          searchSessionId: rebuiltEntry.id,
          searchSessionExpiresAt: new Date(
            rebuiltEntry.expiresAt,
          ).toISOString(),
        },
      };
    }
    return output;
  }
  const builds = extendingSession.entry.blockBuilds;
  let pending = builds.get(candidateBlockStart);
  while (pending) {
    await pending;
    const output = await outputFromRankedBlock(extendingSession);
    if (output && writer?.valid()) {
      reportSession("memory");
      return output;
    }
    pending = builds.get(candidateBlockStart);
  }
  const work = fresh();
  const published = work.then(() => undefined);
  builds.set(candidateBlockStart, published);
  void published.catch(() => undefined);
  try {
    return await work;
  } finally {
    if (builds.get(candidateBlockStart) === published)
      builds.delete(candidateBlockStart);
  }
}

async function executeFreshSearch(
  context: SearchFlowContext,
  options: SearchFlowOptions,
  effectiveDeps: FunctionHandlerDeps,
  session: {
    rebuildingBlock?: MemorySearchSession;
    extendingSession?: SearchSessionRankedList;
    rebuilding: boolean;
    writer?: SessionWriter;
    baseline?: string;
    searchSessionListExists: boolean;
    lookupMs: number;
  },
): Promise<SearchContentRawOutput> {
  const { searchSessionStore } = effectiveDeps.searchWorkflow;
  const {
    input,
    flowStartedAt,
    userId,
    requestedOffset,
    requestedLimit,
    searchMode,
    namedEntityIndexingEnabled,
    rerankWindow,
    shouldRerank,
    broadRerank,
    pageMembershipCheck,
    shouldUseLightweightRerankCandidates,
    candidateBlockStart,
    candidateBlockEnd,
    blockWidth,
    listener,
    searchSessionBaseInput,
    rerankSessionKey,
    key,
    signature,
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
  let entry = extendingSession?.entry;
  const includeSocialBacklinks =
    !!input.query?.trim() &&
    input.includeUserLibrary !== false &&
    !input.publicToken &&
    !options.isPublicSharedSearch &&
    !options.isDemoSearch &&
    !options.isTwitterBotPreview;
  const compactCards = options.compactCards === true;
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
      !canSearchReturnRankingOnly(candidate, effectiveDeps)
    ) {
      return undefined;
    }
    const requestFilters = await prepareSearchSessionFilters({
      input,
      deps: effectiveDeps,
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
      effectiveDeps,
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
      effectiveDeps,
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
      deps: effectiveDeps,
      namedEntityIndexingEnabled,
      onPreparationTimings: preparationTimings.record,
      executionOptions: {
        includeExtraEntities: false,
        includeNotes: input.includeNotes,
        rankingOnly: shouldUseLightweightRerankCandidates,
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
      effectiveDeps,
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
  const deepCandidateOrder = new Map(
    executedSearch.results.map((result, index) => [result.id, index]),
  );
  const shouldPageRankedResults = shouldRerank;
  // Preserve candidate-pool admission order until the Deep reranker. Sorting
  // mixed retrieval scores here would crowd out semantic candidates again
  // and move already-seen results into later blocks as the pool grows.
  const baseResults = (
    broadRerank
      ? [...rankedSearch.results].sort(
          (left, right) =>
            (deepCandidateOrder.get(left.id) ?? Infinity) -
            (deepCandidateOrder.get(right.id) ?? Infinity),
        )
      : rankedSearch.results
  ) as SearchResultEntity[];
  const resultContentIdsByResultId = rankedContentIdsByResultId(baseResults);
  const resultTypesByResultId = executedSearch.rankingOnlyApplied
    ? Object.fromEntries(
        baseResults.map((result) => {
          if (!isPersistedContentEntityType(result.type)) {
            throw new Error(
              `Ranking-only search returned unsupported result type ${result.type}`,
            );
          }
          return [result.id, result.type];
        }),
      )
    : {};
  const admittedIds = extendingSession
    ? new Set([
        ...(extendingSession.payload.earlierCandidateIds ?? []),
        ...[
          extendingSession.payload,
          ...Object.values(extendingSession.payload.followingBlocks ?? {}),
        ].flatMap((block) => block.rerankedBlock?.candidateIds ?? []),
      ])
    : undefined;
  const savedLibraryPageStartedAt = Date.now();
  const savedLibraryPage = executedSearch.pageMembershipCheckApplied
    ? await selectSavedLibraryPage({
        deps: effectiveDeps,
        userId,
        candidateIds: baseResults
          .slice(candidateBlockStart)
          .map((result) => result.id),
        limit: blockWidth,
        resultContentIdsByResultId,
        compact: usesCompactPageEntities(
          compactCards && input.includeChunkContext === true && !shouldRerank,
          prepared.projection,
        ),
      })
    : undefined;
  const savedLibraryPageMs = Date.now() - savedLibraryPageStartedAt;
  const savedLibraryPageIds = savedLibraryPage
    ? new Set(savedLibraryPage.resultIds)
    : undefined;
  const basePagedResults = savedLibraryPageIds
    ? baseResults.filter((result) => savedLibraryPageIds.has(result.id))
    : admittedIds
      ? baseResults
          .filter((result) => !admittedIds.has(result.id))
          .slice(0, blockWidth)
      : shouldPageRankedResults || searchSessionList.builtInRequest
        ? baseResults.slice(candidateBlockStart, candidateBlockEnd)
        : baseResults;
  let hydratedPageSearch: SearchExecutionResult = executedSearch;
  let hydratedBasePagedResults = basePagedResults;
  const shouldDeferPageHydration =
    shouldUseLightweightRerankCandidates && executedSearch.rankingOnlyApplied;
  // The membership check is the page's saved-entity lookup.
  let pageHydrationMs = savedLibraryPageMs;
  type PreloadedChunkMatchContexts = {
    contextsByResultId: SearchChunkMatchContextsByResultId;
    requestedMatchKeys: Set<string>;
    failed: boolean;
    durationMs: number;
  };
  let preloadedChunkMatchContexts: PreloadedChunkMatchContexts | undefined;
  let preloadedChunkMatchContextsTracked:
    TrackedPromise<PreloadedChunkMatchContexts | undefined> | undefined;
  const preloadChunkMatchContextsForResultIds = async (params: {
    resultIds: string[];
    existingContextsByResultId?: SearchChunkMatchContextsByResultId;
  }): Promise<PreloadedChunkMatchContexts | undefined> => {
    if (input.includeChunkContext !== true || params.resultIds.length === 0) {
      return undefined;
    }
    const targetResultIds = new Set(params.resultIds);
    const existingMatchKeys = new Set(
      Object.entries(params.existingContextsByResultId ?? {})
        .filter(([resultId]) => targetResultIds.has(resultId))
        .flatMap(([resultId, contexts]) =>
          (contexts ?? []).map(
            (context) => `${resultId}:${context.matchedSourceContentId}`,
          ),
        ),
    );
    const matchesToLoad = executedSearch.chunkMatches.filter(
      (match) =>
        targetResultIds.has(match.resultId) &&
        !existingMatchKeys.has(
          `${match.resultId}:${match.sourceContentEntityId}`,
        ),
    );
    if (matchesToLoad.length === 0) {
      return undefined;
    }
    const requestedMatchKeys = new Set(
      matchesToLoad.map(
        (match) => `${match.resultId}:${match.sourceContentEntityId}`,
      ),
    );
    const chunkContextStartedAt = Date.now();
    try {
      const contextsByResultId =
        await effectiveDeps.storage.pageInteractions.getSearchChunkMatchContexts(
          {
            matches: matchesToLoad,
            neighborRadius: 0,
          },
        );
      return {
        contextsByResultId,
        requestedMatchKeys,
        failed: false,
        durationMs: Date.now() - chunkContextStartedAt,
      };
    } catch (error) {
      effectiveDeps.services.logger.error(
        "Failed to load search chunk contexts",
        { error },
      );
      effectiveDeps.services?.backendSentry?.captureException(error, {
        context: "search:preload-chunk-contexts",
      });
      return {
        contextsByResultId: {},
        requestedMatchKeys,
        failed: true,
        durationMs: Date.now() - chunkContextStartedAt,
      };
    }
  };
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
        deps: effectiveDeps,
        userId,
        compactCards:
          compactCards && input.includeChunkContext === true && !shouldRerank,
        resultIds: basePagedResults.map((result) => result.id),
        resultContentIdsByResultId,
        resultTypesByResultId,
        retrievalMode: executedSearch.retrievalDebug.retrievalMode,
        projection: prepared.projection,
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
            resultIds: basePagedResults
              .slice(0, requestedLimit)
              .map((result) => result.id),
          }),
        )
      : undefined;
    if (options?.onDeferredChunkContexts) {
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
        deps: effectiveDeps,
        resultIds: hydratedBasePagedResults
          .slice(0, rerankWindow)
          .map((result) => result.id),
        matchedChunksByResultId:
          executedSearch.rankingMatchedChunksByResultId ?? {},
      })
    : undefined;
  const rerankedPage = await rerankSearchResultPage({
    deps: effectiveDeps,
    query: input.query,
    shouldRerank,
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
  const rerankDurationMs = Date.now() - rerankStartedAt;
  const rerankMs =
    rerankedPage.rerankApplied || rerankedPage.qualityDegraded
      ? rerankDurationMs
      : undefined;
  if (executedSearch.retrievalDebug.timings) {
    executedSearch.retrievalDebug.timings.rerankMs = rerankDurationMs;
  }
  const pageOffsetInBlock = requestedOffset - candidateBlockStart;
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
        deps: effectiveDeps,
        userId,
        compactCards: compactCards && input.includeChunkContext === true,
        resultIds: winningResultIds,
        resultContentIdsByResultId,
        resultTypesByResultId,
        retrievalMode: executedSearch.retrievalDebug.retrievalMode,
        projection: prepared.projection,
        searchParams: executedSearch.executedSearchParams,
        includeNotes: input.includeNotes,
        chunkMatches: executedSearch.chunkMatches,
      });
      pageHydrationMs += Date.now() - pageHydrationStartedAt;
      return hydrated;
    })();
    const preloadTracked = trackPromiseSettlement(
      preloadChunkMatchContextsForResultIds({
        resultIds: winningResultIds,
        existingContextsByResultId: rerankedPage.chunkMatchContextsByResultId,
      }),
    );
    if (options?.onDeferredChunkContexts) {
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
  let rerankSessionMeta:
    | Pick<
        SearchContentRawOutput["meta"],
        "searchSessionId" | "searchSessionExpiresAt"
      >
    | undefined;
  let rerankSessionPayload: SearchSessionSnapshotPayloadV2 | undefined;
  if (
    rerankSessionKey &&
    writer &&
    writer.valid() &&
    !searchQualityWarning &&
    !rerankedPage.qualityDegraded
  ) {
    const candidateIds = basePagedResults.map((result) => result.id);
    const candidates = new Set(candidateIds);
    const payload: SearchSessionSnapshotPayloadV2 = {
      version: SEARCH_SESSION_PAYLOAD_V2,
      rankingDependsOnTags: context.rankingDependsOnTags,
      libraryChangeMarker:
        extendingSession?.payload.libraryChangeMarker ?? baseline,
      baseResultIds: rerankedPage.results.map((result) => result.id),
      retrievalDebug: input.debugSearchRetrieval
        ? executedSearch.retrievalDebug
        : undefined,
      rerankedBlock: {
        start: candidateBlockStart,
        candidateIds,
        rerankApplied,
      },
      resultContentIdsByResultId: Object.fromEntries(
        basePagedResults.map((result) => [
          result.id,
          resultContentIdsByResultId[result.id] ?? result.id,
        ]),
      ),
      resultTypesByResultId: Object.fromEntries(
        basePagedResults.map((result) => {
          if (!isPersistedContentEntityType(result.type))
            throw new Error(`Unsupported ranked result type ${result.type}`);
          return [result.id, result.type];
        }),
      ),
      resultScores: [],
      chunkMatches: executedSearch.chunkMatches.filter((match) =>
        candidates.has(match.resultId),
      ),
      hydration: {
        retrievalMode: executedSearch.retrievalDebug.retrievalMode,
        projection: prepared.projection,
        searchParams: executedSearch.executedSearchParams,
        includeNotes: input.includeNotes,
      },
      searchRewriteStatus: executedSearch.searchRewriteStatus,
      searchRewriteWarning: executedSearch.searchRewriteWarning,
      searchQualityWarning,
    };
    if (extendingSession) {
      const root = extendingSession.payload;
      (root.followingBlocks ??= {})[candidateBlockStart] = payload;
      root.nextBlockStart = candidateBlockEnd;
      entry = extendingSession.entry;
      searchSessionStore.resize(entry);
    } else if (writer.valid()) {
      payload.nextBlockStart = candidateBlockEnd;
      if (candidateBlockStart)
        payload.earlierCandidateIds = baseResults
          .slice(0, candidateBlockStart)
          .map((result) => result.id);
      if (session.rebuildingBlock) {
        entry = session.rebuildingBlock;
        entry.state = { status: "ready", payload };
        searchSessionStore.resize(entry);
      } else {
        entry = searchSessionStore.put(userId, rerankSessionKey, {
          status: "ready",
          payload,
        });
      }
    }
    if (entry) {
      rerankSessionMeta = {
        searchSessionId: entry.id,
        searchSessionExpiresAt: new Date(entry.expiresAt).toISOString(),
      };
      rerankSessionPayload = payload;
    }
  }
  const rerankChunkMatchContextsByResultId =
    rerankedPage.chunkMatchContextsByResultId;
  const pagedResultIds = new Set(pagedResults.map((result) => result.id));
  const referencesByResultId: ReferencesByResultId = Object.fromEntries(
    Object.entries(hydratedPageSearch.referencesByContentEntityId).map(
      ([contentEntityId, references]) => [
        contentEntityId,
        {
          contentEntityIds: references.contentEntityIds,
          tagIds: references.tagIds,
        },
      ],
    ),
  );
  // Single-page searches can already have hydrated entities. Restrict
  // expansion to the visible page, including after reranking.
  const targets = new Map<string, string>();
  pagedResults = pagedResults.map((entity) => {
    const contentId = getContentEntityValue(entity, "contentId");
    return collectSocialTarget(
      entity,
      targets,
      typeof contentId === "string" ? contentId : entity.id,
      entity.id,
    );
  });
  const backlinks =
    includeSocialBacklinks && targets.size
      ? effectiveDeps.storage.search.getSocialBacklinks(
          userId,
          targets,
          prepared.projection,
        )
      : undefined;
  const responseReferencedEntities = stripTranscriptPayloadsFromResults(
    hydratedPageSearch.referencedEntities,
  );

  const pagedChunkMatches = hydratedPageSearch.chunkMatches.filter((match) =>
    pagedResultIds.has(match.resultId),
  );
  let chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId = {};
  let chunkContextsByResultId: SearchContentRawOutput["chunkContextsByResultId"] =
    {};

  const chunkContextStartedAt = Date.now();
  let deferredPageChunks: Promise<DeferredSearchChunkContexts> | undefined;
  if (input.includeChunkContext === true && pagedChunkMatches.length > 0) {
    const rerankContextsForPage: SearchChunkMatchContextsByResultId =
      Object.fromEntries(
        Object.entries(rerankChunkMatchContextsByResultId).filter(
          ([resultId]) => pagedResultIds.has(resultId),
        ),
      );
    const pagedChunkMatchKeys = new Set(
      pagedChunkMatches.map(
        (match) => `${match.resultId}:${match.sourceContentEntityId}`,
      ),
    );
    const mergePreloadedChunkContexts = (
      preloaded: PreloadedChunkMatchContexts | undefined,
    ) => {
      const mergedContexts: SearchChunkMatchContextsByResultId =
        Object.fromEntries(
          Object.entries(rerankContextsForPage).map(([resultId, contexts]) => [
            resultId,
            contexts ? [...contexts] : undefined,
          ]),
        );
      const changedResultIds = new Set<string>();
      const existingMatchKeys = new Set(
        Object.entries(mergedContexts).flatMap(([resultId, contexts]) =>
          (contexts ?? []).map(
            (context) => `${resultId}:${context.matchedSourceContentId}`,
          ),
        ),
      );
      if (preloaded) {
        for (const [resultId, contexts] of Object.entries(
          preloaded.contextsByResultId,
        )) {
          if (!pagedResultIds.has(resultId) || !contexts?.length) {
            continue;
          }
          const relevantContexts = contexts.filter((context) => {
            const matchKey = `${resultId}:${context.matchedSourceContentId}`;
            return (
              pagedChunkMatchKeys.has(matchKey) &&
              !existingMatchKeys.has(matchKey)
            );
          });
          if (relevantContexts.length === 0) {
            continue;
          }
          mergedContexts[resultId] = [
            ...(mergedContexts[resultId] ?? []),
            ...relevantContexts,
          ];
          changedResultIds.add(resultId);
          for (const context of relevantContexts) {
            existingMatchKeys.add(
              `${resultId}:${context.matchedSourceContentId}`,
            );
          }
        }
      }
      const missingPagedChunkMatches = pagedChunkMatches.filter((match) => {
        const matchKey = `${match.resultId}:${match.sourceContentEntityId}`;
        return (
          !existingMatchKeys.has(matchKey) &&
          !preloaded?.requestedMatchKeys.has(matchKey)
        );
      });
      return {
        mergedContexts,
        changedResultIds,
        missingPagedChunkMatches,
      };
    };
    const initialMerge = mergePreloadedChunkContexts(undefined);
    if (initialMerge.missingPagedChunkMatches.length === 0) {
      chunkMatchContextsByResultId = rerankContextsForPage;
      chunkContextsByResultId = getPrimaryChunkContextsByResultId(
        chunkMatchContextsByResultId,
      );
    } else if (options?.onDeferredChunkContexts) {
      const settledPreload = preloadedChunkMatchContextsTracked?.getSettled();
      let resolvedInline = false;
      if (settledPreload?.settled === true) {
        if (settledPreload.value?.failed) {
          chunkMatchContextsByResultId = rerankContextsForPage;
          chunkContextsByResultId = getPrimaryChunkContextsByResultId(
            chunkMatchContextsByResultId,
          );
          resolvedInline = true;
        } else if (settledPreload.value != null) {
          const merged = mergePreloadedChunkContexts(settledPreload.value);
          if (merged.missingPagedChunkMatches.length === 0) {
            chunkMatchContextsByResultId = merged.mergedContexts;
            chunkContextsByResultId = getPrimaryChunkContextsByResultId(
              chunkMatchContextsByResultId,
            );
            resolvedInline = true;
          }
        }
        if (resolvedInline && executedSearch.retrievalDebug.timings) {
          executedSearch.retrievalDebug.timings.chunkContextMs =
            (settledPreload.value?.durationMs ?? 0) +
            (Date.now() - chunkContextStartedAt);
        }
      }
      if (!resolvedInline) {
        chunkMatchContextsByResultId = rerankContextsForPage;
        chunkContextsByResultId = getPrimaryChunkContextsByResultId(
          chunkMatchContextsByResultId,
        );
        const deferredChunkContextsPromise =
          (async (): Promise<DeferredSearchChunkContexts> => {
            const deferredStartedAt = Date.now();
            try {
              const resolvedPreloaded = preloadedChunkMatchContextsTracked
                ? await preloadedChunkMatchContextsTracked.promise
                : undefined;
              if (resolvedPreloaded?.failed) {
                if (executedSearch.retrievalDebug.timings) {
                  executedSearch.retrievalDebug.timings.chunkContextMs =
                    resolvedPreloaded.durationMs +
                    (Date.now() - deferredStartedAt);
                  executedSearch.retrievalDebug.timings.totalMs =
                    Date.now() - flowStartedAt;
                }
                return {
                  chunkContextsByResultId: {},
                  chunkMatchContextsByResultId: {},
                };
              }
              const merged = mergePreloadedChunkContexts(resolvedPreloaded);
              if (merged.missingPagedChunkMatches.length > 0) {
                const loadedMissingChunkMatchContexts =
                  await effectiveDeps.storage.pageInteractions.getSearchChunkMatchContexts(
                    {
                      matches: merged.missingPagedChunkMatches,
                      neighborRadius: 0,
                    },
                  );
                for (const [resultId, contexts] of Object.entries(
                  loadedMissingChunkMatchContexts,
                )) {
                  if (!contexts || contexts.length === 0) {
                    continue;
                  }
                  merged.mergedContexts[resultId] = [
                    ...(merged.mergedContexts[resultId] ?? []),
                    ...contexts,
                  ];
                  merged.changedResultIds.add(resultId);
                }
              }
              const deltaChunkMatchContextsByResultId: SearchChunkMatchContextsByResultId =
                Object.fromEntries(
                  [...merged.changedResultIds].flatMap((resultId) => {
                    const contexts = merged.mergedContexts[resultId];
                    return contexts?.length ? [[resultId, contexts]] : [];
                  }),
                );
              if (executedSearch.retrievalDebug.timings) {
                executedSearch.retrievalDebug.timings.chunkContextMs =
                  (resolvedPreloaded?.durationMs ?? 0) +
                  (Date.now() - deferredStartedAt);
                executedSearch.retrievalDebug.timings.totalMs =
                  Date.now() - flowStartedAt;
              }
              return {
                chunkMatchContextsByResultId: deltaChunkMatchContextsByResultId,
                chunkContextsByResultId: getPrimaryChunkContextsByResultId(
                  deltaChunkMatchContextsByResultId,
                ),
              };
            } catch (error) {
              effectiveDeps.services.logger.error(
                "Failed to load search chunk contexts",
                { error },
              );
              effectiveDeps.services?.backendSentry?.captureException(error, {
                context: "search:deferred-chunk-contexts",
              });
              return {
                chunkContextsByResultId: {},
                chunkMatchContextsByResultId: {},
              };
            }
          })();
        deferredPageChunks = deferredChunkContextsPromise;
        options.onDeferredChunkContexts(deferredChunkContextsPromise);
      }
    } else {
      try {
        chunkMatchContextsByResultId = rerankContextsForPage;
        if (!preloadedChunkMatchContexts?.failed) {
          const merged = mergePreloadedChunkContexts(
            preloadedChunkMatchContexts,
          );
          chunkMatchContextsByResultId = merged.mergedContexts;
          const loadedMissingChunkMatchContexts =
            merged.missingPagedChunkMatches.length > 0
              ? await effectiveDeps.storage.pageInteractions.getSearchChunkMatchContexts(
                  {
                    matches: merged.missingPagedChunkMatches,
                    neighborRadius: 0,
                  },
                )
              : {};
          for (const [resultId, contexts] of Object.entries(
            loadedMissingChunkMatchContexts,
          )) {
            if (!contexts || contexts.length === 0) {
              continue;
            }
            chunkMatchContextsByResultId[resultId] = [
              ...(chunkMatchContextsByResultId[resultId] ?? []),
              ...contexts,
            ];
          }
          chunkContextsByResultId = getPrimaryChunkContextsByResultId(
            chunkMatchContextsByResultId,
          );
        }
      } catch (error) {
        effectiveDeps.services.logger.error(
          "Failed to load search chunk contexts",
          { error },
        );
      }
    }
  }
  if (
    executedSearch.retrievalDebug.timings &&
    !deferredPageChunks &&
    executedSearch.retrievalDebug.timings.chunkContextMs == null
  ) {
    executedSearch.retrievalDebug.timings.chunkContextMs =
      (preloadedChunkMatchContexts?.durationMs ?? 0) +
      (Date.now() - chunkContextStartedAt);
  }
  if (backlinks) {
    const related = await backlinks;
    const seen = new Set(responseReferencedEntities.map((entity) => entity.id));
    for (const entity of related.referencedEntities) {
      if (!seen.has(entity.id)) responseReferencedEntities.push(entity);
    }
    for (const [resultId, refs] of Object.entries(
      related.referencesByContentEntityId,
    )) {
      const previous = referencesByResultId[resultId];
      referencesByResultId[resultId] = {
        contentEntityIds: mergeContentEntityReferences(
          previous?.contentEntityIds.map((ref) =>
            typeof ref === "string" ? { id: ref } : ref,
          ),
          refs.contentEntityIds,
        ),
        tagIds: previous?.tagIds ?? [],
      };
    }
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
  options?.onServerTimings?.({
    ...preparationTimings.read(),
    ...executionTimings.read(),
    sessionSource: rebuilding ? "rebuilt" : "none",
    sessionMs: rebuilding ? Date.now() - flowStartedAt : session.lookupMs,
    namedEntityMs: prepared.searchParams.namedEntityResolution?.durationMs,
    rerankMs,
    // Only ranking-only results are loaded after retrieval.
    hydrationMs: executedSearch.rankingOnlyApplied
      ? pageHydrationMs
      : undefined,
  });
  let listSession: MemorySearchSession | undefined;
  const prewarm = (
    entry: MemorySearchSession,
    payload: SearchSessionSnapshotPayloadV2,
    ids: string[],
    onBuild: SearchFlowOptions["onSearchSessionBuild"],
  ) => {
    if (payload.pageMembershipCheck) return;
    scheduleNextPage({
      includeSocialBacklinks,
      entry,
      payload,
      deps: effectiveDeps,
      userId,
      projection: resolveRequestedSearchProjection(input),
      resultIds: ids,
      includeChunkContext: input.includeChunkContext === true,
      compactCards,
      onBuild,
    });
  };
  if (
    key &&
    searchSessionBaseInput &&
    writer &&
    !searchSessionListExists &&
    requestedOffset === 0 &&
    (pagedResults.length || searchSessionList.builtInRequest)
  ) {
    const libraryChangeMarker = baseline;
    const baseInput = searchSessionBaseInput;
    if (writer.valid() && searchSessionList.builtInRequest && !deferDeepList) {
      const payload = buildSessionPayload({
        input,
        prepared,
        listSearch: executedSearch,
        ranked: rankedSearch,
        retrievalTiming: searchSessionList.retrievalTiming,
        libraryChangeMarker,
        signature,
        // Skipped candidates stay in the list: later pages continue
        // after the shown page.
        ...(savedLibraryPage
          ? { firstPage: { executedSearch, results: pagedResults } }
          : {}),
      });
      listSession = searchSessionStore.put(userId, key, {
        status: "ready",
        payload,
      });
      prewarm(
        listSession,
        payload,
        payload.baseResultIds.slice(requestedLimit, requestedLimit * 2),
        options.onSearchSessionBuild,
      );
    } else if (
      writer.valid() &&
      canSearchReturnRankingOnly(prepared, effectiveDeps) &&
      (deferDeepList ||
        !hasQueryDerivedSearchFilters(
          executedSearch.executedSearchParams.filters,
          await prepareSearchSessionFilters({
            input,
            deps: effectiveDeps,
            userId,
          }),
        ))
    ) {
      // Publish the promise now; the stream starts its work after closing.
      let resolve!: (payload: SearchSessionSnapshotPayloadV2) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<SearchSessionSnapshotPayloadV2>(
        (ok, fail) => {
          resolve = ok;
          reject = fail;
        },
      );
      void promise.catch(() => undefined);
      if (writer.valid()) {
        const building = searchSessionStore.put(userId, key, {
          status: "building",
          promise,
        });
        listSession = building;
        const listBuild = searchSessionStore.beginListBuild(userId, key);
        const build = async () => {
          try {
            const filters = deferDeepList
              ? executedSearch.executedSearchParams.filters
              : await prepareSearchSessionFilters({
                  input: baseInput,
                  deps: effectiveDeps,
                  userId,
                });
            const deep = await executeSessionPool(
              {
                ...prepared,
                searchParams: {
                  ...executedSearch.executedSearchParams,
                  compiledSearchPlan: undefined,
                  filters,
                },
              },
              {
                ...effectiveDeps,
                request: new Request(effectiveDeps.request.url, {
                  method: effectiveDeps.request.method,
                  headers: effectiveDeps.request.headers,
                  signal: listBuild.signal,
                }),
              },
              input,
              SEARCH_SESSION_CANDIDATE_LIMIT,
              pageMembershipCheck,
            );
            listBuild.finish();
            const payload = buildSessionPayload({
              input,
              prepared,
              listSearch: deep.search,
              ranked: deep.ranked,
              retrievalTiming: deep.timing,
              libraryChangeMarker,
              signature,
              firstPage: {
                executedSearch,
                results: pagedResults,
              },
            });
            building.state = { status: "ready", payload };
            searchSessionStore.resize(building);
            resolve(payload);
            const view = await sessionView({
              input,
              baseInput,
              deps: effectiveDeps,
              userId,
              session: { entry: building, payload },
              signature,
              memoize: listener.isHealthy(),
            });
            let warming: Promise<void> | undefined;
            prewarm(
              building,
              payload,
              view.ids.slice(
                pagedResults.length,
                pagedResults.length + requestedLimit,
              ),
              (task) => {
                warming = task();
              },
            );
            await warming;
          } catch (error) {
            searchSessionStore.delete(building);
            // A cancelled build was replaced by another query.
            if (!listBuild.signal.aborted)
              effectiveDeps.services.backendSentry.captureException(error, {
                context: "search:session-list-build",
              });
            reject(error);
          } finally {
            listBuild.finish();
          }
        };
        if (options.onSearchSessionBuild) options.onSearchSessionBuild(build);
        else {
          const task = build();
          effectiveDeps.services.edgeRuntime.getWaitUntil()?.(task);
        }
      }
    }
  } else if (entry && rerankSessionPayload) {
    const nextOffset = pageOffsetInBlock + requestedLimit;
    prewarm(
      entry,
      rerankSessionPayload,
      rerankSessionPayload.baseResultIds.slice(
        nextOffset,
        nextOffset + requestedLimit,
      ),
      options.onSearchSessionBuild,
    );
  }
  const pageSession = listSession ?? entry;
  if (pageSession && writer?.valid() && !savedLibraryPage) {
    const projection = resolveRequestedSearchProjection(input);
    const ids = pageReadyOutput.results.map((result) => result.id);
    const key = sessionPageKey(
      rerankSessionPayload?.rerankedBlock?.start,
      ids,
      input.includeChunkContext === true,
      compactCards,
      projection,
    );
    const compact = <T extends ContentEntity>(entity: T) =>
      compactCards && !projection.includeFields?.length
        ? compactCachedSessionEntity(entity)
        : entity;
    const page: HydratedPageEntry = {
      resultIds: ids,
      projection,
      includeNotes: input.includeNotes,
      includeChunkContext: input.includeChunkContext === true,
      results: pageReadyOutput.results.map(compact),
      extraEntities: pageReadyOutput.extraEntities.map(compact),
      referencedEntities: pageReadyOutput.referencedEntities.map(compact),
      referencesByResultId: pageReadyOutput.referencesByResultId,
      referencedTags: pageReadyOutput.referencedTags,
      chunkMatchContextsByResultId:
        pageReadyOutput.chunkMatchContextsByResultId,
    };
    const completePage = deferredPageChunks
      ? deferredPageChunks.then((chunks) => ({
          ...page,
          chunkMatchContextsByResultId: {
            ...page.chunkMatchContextsByResultId,
            ...chunks.chunkMatchContextsByResultId,
          },
        }))
      : page;
    searchSessionStore.setPage(pageSession, key, completePage);
  }
  return {
    ...pageReadyOutput,
    meta: {
      ...pageReadyOutput.meta,
      ...resolveInitialSearchPaginationMeta({
        shouldPageRankedResults,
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
              ? basePagedResults.length ===
                candidateBlockEnd - candidateBlockStart
              : true,
            nextOffset: nextCandidateOffset,
          }
        : {}),
    },
  };
}

/**
 * Unified search that combines shared parsing + relevance prep.
 *
 * DB path:
 * - Use direct retrieval when there is no named-entity filter. The search
 *   mode and backend determine whether it uses SQL or Qdrant.
 * - With a named-entity filter, use the `pageInteractions` storage methods
 *   for lexical or hybrid search.
 * - /api/v1/functions/search uses the rich API wrapper for response shaping and optional rerank
 * - this shared path still provides the core query/filtering behavior underneath both routes
 */
export async function searchContent(
  input: SearchContentInput,
  deps: FunctionHandlerDeps,
): Promise<SearchContentResult> {
  const { userId } = deps;
  if (!userId) {
    throw new Error("User not authenticated");
  }
  try {
    const { prepared, executedSearch } =
      await prepareAndExecuteSearchWithRewriteGate({
        input,
        deps,
        executionOptions: {
          includeExtraEntities: false,
          includeNotes: input.includeNotes,
        },
      });
    const { results, extraEntities, chunkMatches } = executedSearch;
    return {
      results: stripTranscriptPayloadsFromResults(results),
      extraEntities: stripTranscriptPayloadsFromResults(extraEntities),
      chunkMatches,
      meta: buildSearchMeta({
        offset: prepared.offset,
        limit: prepared.limit,
        returnedCount: results.length,
        remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
      }),
    };
  } catch (error) {
    deps.services.logger.error("Search content error", { error });
    return {
      results: [],
      error: normalizeSearchError(error),
      meta: buildSearchMeta({
        offset: 0,
        limit: 0,
        returnedCount: 0,
        remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
      }),
    };
  }
}
