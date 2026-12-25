import { Cause, Effect, Exit } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SearchContentRawOutput,
  SearchResultEntity,
} from "@app/common/features/cloud-functions/services/types";
import type { SearchSessionWriter } from "./search-session-store";
import type {
  SearchFlowOptions,
  SearchFlowContext,
} from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  isRequestDisconnectError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { compactCachedSessionEntity } from "./search-result-entities";
import { canSearchReturnRankingOnly } from "./execute-prepared-search";
import {
  resolveRequestedSearchProjection,
  sessionPageKey,
  scheduleNextPage,
  warmUpNextPage,
} from "./search-session-pages";
import {
  buildSessionPayload,
  executeSessionPool,
  SEARCH_SESSION_CANDIDATE_LIMIT,
} from "./search-session-pool";
import {
  prepareSearchSessionFilters,
  sessionView,
  hasQueryDerivedSearchFilters,
} from "./search-session-view";
import { startSearchSessionBuild, wasStopped } from "./search-session-build";
import { withRequestSignal } from "./shared-work";
import type { retrieveFreshSearchCandidates } from "./retrieve-fresh-search-candidates";
import type { SearchFlowInput } from "../logic/types";
import type {
  DeferredSearchChunkContexts,
  SearchSessionSnapshotPayloadV2,
  HydratedPageEntry,
  MemorySearchSession,
} from "./types";

/** The shown page and the search that a fresh request can keep for later pages. */
type FreshSearchPublication = {
  context: Pick<
    SearchFlowContext,
    | "input"
    | "userId"
    | "requestedOffset"
    | "requestedLimit"
    | "key"
    | "searchSessionBaseInput"
    | "signature"
    | "listener"
    | "pageMembershipCheck"
  >;
  deps: FunctionHandlerDeps;
  onSearchSessionBuild: SearchFlowOptions["onSearchSessionBuild"];
  includeSocialBacklinks: boolean;
  compactCards: boolean;
  writer: SearchSessionWriter | undefined;
  baseline: string | undefined;
  searchSessionListExists: boolean;
  search: Effect.Success<ReturnType<typeof retrieveFreshSearchCandidates>>;
  pagedResults: SearchResultEntity[];
  /** Whether the page skipped candidates that are not in the library. */
  hasSavedLibraryPage: boolean;
  pageOffsetInBlock: number;
  entry: MemorySearchSession | undefined;
  rerankSessionPayload: SearchSessionSnapshotPayloadV2 | undefined;
  pageReadyOutput: SearchContentRawOutput;
  deferredPageChunks: Promise<DeferredSearchChunkContexts> | undefined;
};
type SessionPage = {
  entry: MemorySearchSession;
  payload: SearchSessionSnapshotPayloadV2;
  resultIds: string[];
};

const toNextPageInput = (
  {
    context: { input, userId },
    deps,
    includeSocialBacklinks,
    compactCards,
  }: Pick<
    FreshSearchPublication,
    "context" | "deps" | "includeSocialBacklinks" | "compactCards"
  >,
  page: SessionPage,
) => ({
  ...page,
  deps,
  userId,
  includeSocialBacklinks,
  compactCards,
  includeChunkContext: input.includeChunkContext === true,
  projection: resolveRequestedSearchProjection(input),
});

/**
 * Publishes the result list before the search that completes it runs. The
 * stream starts that search after it closes.
 */
function startSearchSessionListBuild({
  publication,
  key,
  baseInput,
}: {
  publication: FreshSearchPublication;
  key: string;
  baseInput: SearchFlowInput;
}): MemorySearchSession {
  const { context, deps, onSearchSessionBuild, search, pagedResults } =
    publication;
  const {
    input,
    userId,
    requestedLimit,
    signature,
    listener,
    pageMembershipCheck,
  } = context;
  const { prepared, executedSearch, deferDeepList } = search;
  const { searchSessionStore } = deps.searchWorkflow;
  const list = startSearchSessionBuild({
    store: searchSessionStore,
    userId,
    key,
  });
  const listBuild = searchSessionStore.beginListBuild(userId, key);
  const { signal } = listBuild;
  // Another query can cancel this build before the stream starts it.
  signal.addEventListener("abort", list.stop, { once: true });
  const listDeps = withRequestSignal(deps, signal);
  const completeList = Effect.gen(function* () {
    const filters = deferDeepList
      ? executedSearch.executedSearchParams.filters
      : yield* prepareSearchSessionFilters({
          input: baseInput,
          deps: listDeps,
          userId,
        });
    const deep = yield* executeSessionPool(
      {
        ...prepared,
        searchParams: {
          ...executedSearch.executedSearchParams,
          compiledSearchPlan: undefined,
          filters,
        },
      },
      listDeps,
      input,
      SEARCH_SESSION_CANDIDATE_LIMIT,
      pageMembershipCheck,
    );
    listBuild.finish();
    const payload = yield* buildSessionPayload({
      input,
      prepared,
      listSearch: deep.search,
      ranked: deep.ranked,
      retrievalTiming: deep.timing,
      libraryChangeMarker: publication.baseline,
      signature,
      firstPage: {
        executedSearch,
        goodMatchResultIds: search.rankedSearch.goodMatchResultIds,
        results: pagedResults,
      },
    });
    list.complete(payload);
    const view = yield* sessionView({
      input,
      baseInput,
      deps,
      userId,
      session: { entry: list.session, payload },
      signature,
      memoize: listener.isHealthy(),
    });
    yield* warmUpNextPage(
      toNextPageInput(publication, {
        entry: list.session,
        payload,
        resultIds: view.ids.slice(
          pagedResults.length,
          pagedResults.length + requestedLimit,
        ),
      }),
    );
  }).pipe(
    Effect.onExit((exit) =>
      Effect.sync(() => {
        listBuild.finish();
        if (Exit.isSuccess(exit)) return;
        if (wasStopped(exit)) {
          list.stop();
          return;
        }
        const error = Cause.squash(exit.cause);
        list.fail(error);
        deps.services.backendSentry.captureException(error, {
          context: "search:session-list-build",
        });
      }),
    ),
    // The report above owns a failure, so the stream does not see it.
    Effect.exit,
    Effect.asVoid,
  );
  const build = async () => {
    try {
      await runBoundaryEffect(completeList, { signal });
    } catch (error) {
      if (!isRequestDisconnectError(error, signal)) throw error;
    }
  };
  if (onSearchSessionBuild) onSearchSessionBuild(build);
  else {
    // Later pages wait for the list, so it is built without waitUntil too.
    const task = build();
    deps.services.edgeRuntime.getWaitUntil()?.(task);
  }
  return list.session;
}

/** Keeps the shown page, so that a return to it needs no search. */
function storeShownPage(
  pageSession: MemorySearchSession,
  publication: Pick<
    FreshSearchPublication,
    | "context"
    | "deps"
    | "compactCards"
    | "rerankSessionPayload"
    | "pageReadyOutput"
    | "deferredPageChunks"
  >,
): void {
  const {
    context,
    deps,
    compactCards,
    rerankSessionPayload,
    pageReadyOutput,
    deferredPageChunks,
  } = publication;
  const { input } = context;
  const { searchSessionStore } = deps.searchWorkflow;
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
    chunkMatchContextsByResultId: pageReadyOutput.chunkMatchContextsByResultId,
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

/**
 * Stores what later pages of a fresh search need: its ranked result list and
 * the shown page. Returns the session of the result list.
 */
export const publishFreshSearchSession = Effect.fnUntraced(function* (
  publication: FreshSearchPublication,
): Effect.fn.Return<MemorySearchSession | undefined, unknown> {
  const {
    context,
    deps,
    onSearchSessionBuild,
    writer,
    baseline,
    searchSessionListExists,
    search,
    pagedResults,
    hasSavedLibraryPage,
    pageOffsetInBlock,
    entry,
    rerankSessionPayload,
  } = publication;
  const {
    input,
    userId,
    requestedOffset,
    requestedLimit,
    key,
    searchSessionBaseInput,
    signature,
  } = context;
  const {
    prepared,
    executedSearch,
    rankedSearch,
    searchSessionList,
    deferDeepList,
  } = search;
  const { searchSessionStore } = deps.searchWorkflow;
  let listSession: MemorySearchSession | undefined;
  const scheduleSessionPage = (page: SessionPage) =>
    scheduleNextPage({
      ...toNextPageInput(publication, page),
      onBuild: onSearchSessionBuild,
    });
  if (
    key &&
    searchSessionBaseInput &&
    writer &&
    !searchSessionListExists &&
    requestedOffset === 0 &&
    (pagedResults.length || searchSessionList.builtInRequest)
  ) {
    if (writer.valid() && searchSessionList.builtInRequest && !deferDeepList) {
      const payload = yield* buildSessionPayload({
        input,
        prepared,
        listSearch: executedSearch,
        ranked: rankedSearch,
        retrievalTiming: searchSessionList.retrievalTiming,
        libraryChangeMarker: baseline,
        signature,
        // Skipped candidates stay in the list: later pages continue
        // after the shown page.
        ...(hasSavedLibraryPage
          ? {
              firstPage: {
                executedSearch,
                goodMatchResultIds: rankedSearch.goodMatchResultIds,
                results: pagedResults,
              },
            }
          : {}),
      });
      // An empty list has no later pages. The index can still miss a new page,
      // so the next search must read it again.
      if (payload.listComplete && !payload.baseResultIds.length) return;
      listSession = searchSessionStore.put(userId, key, {
        status: "ready",
        payload,
      });
      scheduleSessionPage({
        entry: listSession,
        payload,
        resultIds: payload.baseResultIds.slice(
          requestedLimit,
          requestedLimit * 2,
        ),
      });
    } else if (
      writer.valid() &&
      canSearchReturnRankingOnly(prepared, deps) &&
      (deferDeepList ||
        !hasQueryDerivedSearchFilters(
          executedSearch.executedSearchParams.filters,
          yield* prepareSearchSessionFilters({
            input,
            deps,
            userId,
          }),
        )) &&
      // The filters above can take time, and an edit can end the write.
      writer.valid()
    ) {
      listSession = startSearchSessionListBuild({
        publication,
        key,
        baseInput: searchSessionBaseInput,
      });
    }
  } else if (entry && rerankSessionPayload) {
    const nextOffset = pageOffsetInBlock + requestedLimit;
    scheduleSessionPage({
      entry,
      payload: rerankSessionPayload,
      resultIds: rerankSessionPayload.baseResultIds.slice(
        nextOffset,
        nextOffset + requestedLimit,
      ),
    });
  }
  const pageSession = listSession ?? entry;
  if (pageSession && writer?.valid() && !hasSavedLibraryPage) {
    storeShownPage(pageSession, publication);
  }
  return listSession;
});
