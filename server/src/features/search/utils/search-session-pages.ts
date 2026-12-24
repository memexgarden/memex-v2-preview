import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  type SearchResultProjection,
  buildSearchResultProjection,
} from "@app/common/features/search/utils/stream-search";
import type {
  SearchChunkMatchContextsByResultId,
  SearchContentRawOutput,
  ReferencesByResultId,
} from "@app/common/features/cloud-functions/services/types";
import type { SearchSessionRankedList } from "./search-session-store";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";
import {
  usesCompactPageEntities,
  compactCachedSessionEntity,
  stripTranscriptPayloadFromEntity,
} from "./search-result-entities";
import { keepGoodMatches } from "./rank-by-match-evidence";
import { EMPTY_SEARCH_REMAINING_USAGE_BALANCE } from "./search-usage-balance";
import {
  selectSavedLibraryPage,
  hydrateRankedSearchPageEffect,
} from "./hydrate-search-page";
import type { SearchFlowInput } from "../logic/types";
import type {
  SearchSessionSnapshotPayloadV2,
  HydratedPageEntry,
  MemorySearchSession,
} from "./types";

// Result cards show at most this many matched snippets.
export const MAX_STREAM_RESULT_CHUNK_MATCHES = 3;

// Keep cached pre-warmed page payloads bounded to one page of compact cards.
const MAX_PREWARMED_HYDRATED_PAGE_RESULTS = 30;

export function getPrimaryChunkContextsByResultId(
  chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId,
): SearchContentRawOutput["chunkContextsByResultId"] {
  return Object.fromEntries(
    Object.entries(chunkMatchContextsByResultId).flatMap(
      ([resultId, contexts]) =>
        contexts?.[0] != null ? [[resultId, contexts[0]]] : [],
    ),
  );
}

export const resolveRequestedSearchProjection = (
  input: SearchFlowInput,
): SearchResultProjection =>
  input.projection ?? buildSearchResultProjection(input);

type SessionPageInput = {
  includeSocialBacklinks: boolean;
  deps: FunctionHandlerDeps;
  userId: string;
  payload: SearchSessionSnapshotPayloadV2;
  /**
   * The page's results. With `pageLimit`, the candidates in order, from
   * which the page keeps up to `pageLimit` that are still saved.
   */
  resultIds: string[];
  pageLimit?: number;
  includeChunkContext: boolean;
  compactCards: boolean;
  projection: SearchResultProjection;
};

const hydrateSessionPage = Effect.fnUntraced(function* (
  params: SessionPageInput,
): Effect.fn.Return<HydratedPageEntry, unknown> {
  const compactCards = params.compactCards && params.includeChunkContext;
  const savedLibraryPage =
    params.pageLimit != null
      ? yield* selectSavedLibraryPage({
          deps: params.deps,
          userId: params.userId,
          candidateIds: params.resultIds,
          limit: params.pageLimit,
          resultContentIdsByResultId: params.payload.resultContentIdsByResultId,
          compact: usesCompactPageEntities(compactCards, params.projection),
        })
      : undefined;
  const resultIds = savedLibraryPage?.resultIds ?? params.resultIds;
  const resultIdSet = new Set(resultIds);
  const pagedChunkMatches = params.payload.chunkMatches.filter((match) =>
    resultIdSet.has(match.resultId),
  );
  const [hydratedPage, rawChunkMatchContextsByResultId] = yield* Effect.all(
    [
      hydrateRankedSearchPageEffect({
        includeSocialBacklinks: params.includeSocialBacklinks,
        deps: params.deps,
        userId: params.userId,
        resultIds,
        resultContentIdsByResultId: params.payload.resultContentIdsByResultId,
        resultTypesByResultId: params.payload.resultTypesByResultId,
        retrievalMode: params.payload.hydration.retrievalMode,
        projection: params.projection,
        compactCards,
        searchParams: params.payload.hydration.searchParams,
        includeNotes: params.payload.hydration.includeNotes,
        chunkMatches: params.payload.chunkMatches,
        savedLibraryEntities: savedLibraryPage?.entities,
      }),
      params.includeChunkContext && pagedChunkMatches.length > 0
        ? readEffect(() =>
            params.deps.storage.pageInteractions.getSearchChunkMatchContexts({
              matches: pagedChunkMatches,
              neighborRadius: 0,
            }),
          )
        : Effect.succeed<SearchChunkMatchContextsByResultId>({}),
    ],
    { concurrency: "unbounded" },
  );
  const referencesByResultId: ReferencesByResultId = Object.fromEntries(
    Object.entries(hydratedPage.referencesByContentEntityId).map(
      ([contentEntityId, references]) => [
        contentEntityId,
        {
          contentEntityIds: references.contentEntityIds,
          tagIds: references.tagIds,
        },
      ],
    ),
  );
  const chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId =
    Object.fromEntries(
      Object.entries(rawChunkMatchContextsByResultId).flatMap(
        ([resultId, contexts]) =>
          contexts && contexts.length > 0
            ? [
                [
                  resultId,
                  contexts.slice(0, MAX_STREAM_RESULT_CHUNK_MATCHES),
                ] as const,
              ]
            : [],
      ),
    );
  const compact = <T extends ContentEntity>(entity: T) =>
    params.compactCards && !params.projection.includeFields?.length
      ? compactCachedSessionEntity(entity)
      : (stripTranscriptPayloadFromEntity(entity) as T);
  return {
    resultIds: [...resultIds],
    ...(savedLibraryPage
      ? {
          savedLibraryPage: {
            consumedCandidateCount: savedLibraryPage.consumedCandidateCount,
            hasMoreCandidates: savedLibraryPage.hasMoreCandidates,
          },
        }
      : {}),
    includeNotes: params.payload.hydration.includeNotes,
    projection: params.projection,
    includeChunkContext: params.includeChunkContext,
    results: hydratedPage.results.map((result) => compact(result)),
    extraEntities: hydratedPage.extraEntities.map((entity) => compact(entity)),
    referencesByResultId,
    referencedEntities: hydratedPage.referencedEntities.map((entity) =>
      compact(entity),
    ),
    referencedTags: hydratedPage.referencedTags,
    chunkMatchContextsByResultId,
  };
});

export function sessionPageKey(
  blockStart: number | undefined,
  ids: string[],
  includeChunkContext: boolean,
  compact: boolean,
  projection: SearchResultProjection,
) {
  return JSON.stringify([
    blockStart,
    ids,
    includeChunkContext,
    compact,
    projection,
  ]);
}

const getSessionPage = (
  entry: MemorySearchSession,
  params: SessionPageInput,
): Effect.Effect<HydratedPageEntry, unknown> =>
  Effect.suspend(() => {
    // A reused ranking can outlive a save. Only reuse the ranked IDs so the
    // page hydration checks membership on every response.
    if (params.pageLimit != null) return hydrateSessionPage(params);
    const key = sessionPageKey(
      params.payload.rerankedBlock?.start,
      params.resultIds,
      params.includeChunkContext,
      params.compactCards,
      params.projection,
    );
    const cached = entry.pages.get(key);
    if (cached) {
      entry.pages.delete(key);
      entry.pages.set(key, cached);
      return cached instanceof Promise
        ? readEffect(() => cached)
        : Effect.succeed(cached);
    }
    // The requests of a session share this load, so none of them can end it.
    const promise = runBoundaryEffect(hydrateSessionPage(params));
    params.deps.searchWorkflow.searchSessionStore.setPage(entry, key, promise);
    return readEffect(() => promise);
  });

type NextPageInput = Omit<SessionPageInput, "pageLimit"> & {
  entry: MemorySearchSession;
};

export const warmUpNextPage = (params: NextPageInput): Effect.Effect<void> =>
  Effect.suspend(() =>
    canWarmUpNextPage(params) &&
    params.deps.searchWorkflow.searchSessionStore.isCurrent(params.entry)
      ? getSessionPage(params.entry, params).pipe(
          Effect.asVoid,
          Effect.catch((error) =>
            Effect.sync(() => {
              params.deps.services.backendSentry.captureException(error, {
                context: "search:session-page-prewarm",
              });
            }),
          ),
        )
      : Effect.void,
  );

const canWarmUpNextPage = (params: NextPageInput): boolean =>
  !params.payload.pageMembershipCheck &&
  params.resultIds.length > 0 &&
  params.resultIds.length <= MAX_PREWARMED_HYDRATED_PAGE_RESULTS;

export function scheduleNextPage({
  onBuild,
  ...params
}: NextPageInput & {
  onBuild?: (build: () => Promise<void>) => void;
}) {
  if (canWarmUpNextPage(params))
    onBuild?.(() => runBoundaryEffect(warmUpNextPage(params)));
}

export const outputFromSession = Effect.fnUntraced(function* (params: {
  input: SearchFlowInput;
  deps: FunctionHandlerDeps;
  session: SearchSessionRankedList;
  ids: string[];
  offset: number;
  limit: number;
  compactCards: boolean;
  onBuild?: (build: () => Promise<void>) => void;
}): Effect.fn.Return<SearchContentRawOutput, unknown> {
  const { entry, payload } = params.session;
  // A membership-checked list fills the page from the candidates after
  // the offset; offsets count the candidates each page consumed.
  const pageLimit = payload.pageMembershipCheck ? params.limit : undefined;
  const candidatesFrom = (offset: number) =>
    pageLimit != null
      ? params.ids.slice(offset)
      : params.ids.slice(offset, offset + params.limit);
  const hydration = {
    includeSocialBacklinks:
      !!params.input.query?.trim() && params.input.includeUserLibrary !== false,
    deps: params.deps,
    userId: entry.userId,
    payload,
    includeChunkContext: params.input.includeChunkContext === true,
    compactCards: params.compactCards,
    projection: resolveRequestedSearchProjection(params.input),
  };
  const page = yield* getSessionPage(entry, {
    ...hydration,
    pageLimit,
    resultIds: candidatesFrom(params.offset),
  });
  const ids = page.resultIds;
  const nextOffset =
    params.offset +
    (page.savedLibraryPage?.consumedCandidateCount ?? ids.length);
  scheduleNextPage({
    ...hydration,
    entry,
    resultIds: candidatesFrom(nextOffset),
    onBuild: params.onBuild,
  });
  return {
    results: page.results,
    extraEntities: page.extraEntities,
    referencesByResultId: page.referencesByResultId,
    referencedEntities: page.referencedEntities,
    referencedTags: page.referencedTags,
    chunkMatchContextsByResultId: page.chunkMatchContextsByResultId,
    chunkContextsByResultId: getPrimaryChunkContextsByResultId(
      page.chunkMatchContextsByResultId,
    ),
    rerankQualityDegraded: false,
    meta: {
      offset: params.offset,
      limit: params.limit,
      returnedCount: page.results.length,
      hasMore:
        (page.savedLibraryPage
          ? page.savedLibraryPage.hasMoreCandidates
          : nextOffset < params.ids.length) || payload.listComplete === false,
      nextOffset,
      searchSessionId: entry.id,
      searchSessionExpiresAt: new Date(entry.expiresAt).toISOString(),
      searchSessionReused: true,
      searchQueryEventId: entry.userQueryEventId,
      baseResultIds: ids,
      goodMatchResultIds: keepGoodMatches(payload.goodMatchResultIds, ids),
      searchRewriteStatus: payload.searchRewriteStatus,
      searchRewriteWarning: payload.searchRewriteWarning,
      searchQualityWarning: payload.searchQualityWarning,
      rerankApplied: false,
      remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
      usageMicrosCharged: 0,
      ...(params.input.debugSearchRetrieval
        ? { retrievalDebug: payload.retrievalDebug }
        : {}),
    },
  };
});
