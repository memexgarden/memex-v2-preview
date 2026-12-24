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
import { compactCachedSessionEntity } from "./search-result-entities";
import { canSearchReturnRankingOnly } from "./execute-prepared-search";
import {
  resolveRequestedSearchProjection,
  sessionPageKey,
  scheduleNextPage,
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
  search: Awaited<ReturnType<typeof retrieveFreshSearchCandidates>>;
  pagedResults: SearchResultEntity[];
  /** Whether the page skipped candidates that are not in the library. */
  hasSavedLibraryPage: boolean;
  pageOffsetInBlock: number;
  entry: MemorySearchSession | undefined;
  rerankSessionPayload: SearchSessionSnapshotPayloadV2 | undefined;
  pageReadyOutput: SearchContentRawOutput;
  deferredPageChunks: Promise<DeferredSearchChunkContexts> | undefined;
};
type PrewarmPage = (
  entry: MemorySearchSession,
  payload: SearchSessionSnapshotPayloadV2,
  ids: string[],
  onBuild: SearchFlowOptions["onSearchSessionBuild"],
) => void;

/** Publishes the result list before the search that completes it runs. */
function startSearchSessionListBuild({
  publication,
  key,
  baseInput,
  writer,
  prewarm,
}: {
  publication: Pick<
    FreshSearchPublication,
    | "context"
    | "deps"
    | "onSearchSessionBuild"
    | "baseline"
    | "search"
    | "pagedResults"
  >;
  key: string;
  baseInput: SearchFlowInput;
  writer: SearchSessionWriter;
  prewarm: PrewarmPage;
}): MemorySearchSession | undefined {
  const {
    context,
    deps,
    onSearchSessionBuild,
    baseline: libraryChangeMarker,
    search,
    pagedResults,
  } = publication;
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
  // Publish the promise now; the stream starts its work after closing.
  let resolve!: (payload: SearchSessionSnapshotPayloadV2) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<SearchSessionSnapshotPayloadV2>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  void promise.catch(() => undefined);
  if (writer.valid()) {
    const building = searchSessionStore.put(userId, key, {
      status: "building",
      promise,
    });
    const listBuild = searchSessionStore.beginListBuild(userId, key);
    const build = async () => {
      try {
        const filters = deferDeepList
          ? executedSearch.executedSearchParams.filters
          : await prepareSearchSessionFilters({
              input: baseInput,
              deps,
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
            ...deps,
            request: new Request(deps.request.url, {
              method: deps.request.method,
              headers: deps.request.headers,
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
            goodMatchResultIds: search.rankedSearch.goodMatchResultIds,
            results: pagedResults,
          },
        });
        building.state = { status: "ready", payload };
        searchSessionStore.resize(building);
        resolve(payload);
        const view = await sessionView({
          input,
          baseInput,
          deps,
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
          deps.services.backendSentry.captureException(error, {
            context: "search:session-list-build",
          });
        reject(error);
      } finally {
        listBuild.finish();
      }
    };
    if (onSearchSessionBuild) onSearchSessionBuild(build);
    else {
      const task = build();
      deps.services.edgeRuntime.getWaitUntil()?.(task);
    }
    return building;
  }
  return undefined;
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
export async function publishFreshSearchSession(
  publication: FreshSearchPublication,
): Promise<MemorySearchSession | undefined> {
  const {
    context,
    deps,
    onSearchSessionBuild,
    includeSocialBacklinks,
    compactCards,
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
  const prewarm: PrewarmPage = (entry, payload, ids, onBuild) => {
    if (payload.pageMembershipCheck) return;
    scheduleNextPage({
      includeSocialBacklinks,
      entry,
      payload,
      deps,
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
      listSession = searchSessionStore.put(userId, key, {
        status: "ready",
        payload,
      });
      prewarm(
        listSession,
        payload,
        payload.baseResultIds.slice(requestedLimit, requestedLimit * 2),
        onSearchSessionBuild,
      );
    } else if (
      writer.valid() &&
      canSearchReturnRankingOnly(prepared, deps) &&
      (deferDeepList ||
        !hasQueryDerivedSearchFilters(
          executedSearch.executedSearchParams.filters,
          await prepareSearchSessionFilters({
            input,
            deps,
            userId,
          }),
        ))
    ) {
      listSession = startSearchSessionListBuild({
        publication,
        key,
        baseInput,
        writer,
        prewarm,
      });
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
      onSearchSessionBuild,
    );
  }
  const pageSession = listSession ?? entry;
  if (pageSession && writer?.valid() && !hasSavedLibraryPage) {
    storeShownPage(pageSession, publication);
  }
  return listSession;
}
