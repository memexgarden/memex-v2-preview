import {
  mergeContentEntityReferences,
  type ContentReferences,
  type ContentEntity,
  type TagEntity,
} from "@app/common/features/page-interactions/types";
import { projectContentEntity } from "@app/common/features/page-interactions/storage";
import {
  buildSearchMeta,
  buildSearchResultProjection,
  normalizeSearchError,
  SearchRequestPreparationLogic,
  type PreparedSearchRequest,
  type SearchResultProjection,
} from "@app/common/features/search/logic";
import {
  isPersistedContentEntityType,
  type PersistedContentEntityType,
} from "@app/common/features/page-interactions/content-entity-types";
import type {
  ReferencesByResultId,
  SearchChunkMatchContextsByResultId,
  SearchContentRawOutput,
  SearchIncludeNotesOption,
  SearchQualityWarning,
  SearchRetrievalDebug,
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
import {
  resolveEligibleContentIdsFromResultTypes,
  resolvePureContentTypeNarrowingTypes,
  resolveSearchSessionView,
} from "./search-session-scope";
import { compileQdrantSearchScope } from "./qdrant-scope";
import { EMBED_MODEL } from "./constants";
import type { SearchRetrievalTiming } from "../logic/search-retrieval-logic";
import type {
  SearchExecutionResult,
  SearchChunkMatch,
} from "./search-execution-types";
import {
  normalizeIncludeNotesForRpc,
  normalizeIncludeNotesOption,
} from "./search-include-notes";
import type {
  SearchContentInput,
  SearchContentResult,
  SearchFlowInput,
} from "./search-request-types";
import {
  getContentEntityValue,
  stripTranscriptPayloadFromEntity,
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
  applyLexicalTermCoverageBoostWithDiagnostic,
  shouldApplyLexicalTermCoverageBoost,
} from "./lexical-coverage-boost";
import {
  loadRankingEvidence,
  rerankSearchResultPage,
} from "./rerank-search-page";
import { EMPTY_SEARCH_REMAINING_USAGE_BALANCE } from "./search-usage-balance";
import {
  getSearchRouting,
  getDirectRpcAuthContext,
  getRequestScopedPageInteractionsStorage,
} from "./search-retrieval-access";
import { executeHybridSearchRpcDirect } from "./search-rpc-execution";
import { buildSearchFilterRpcParams } from "./search-rpc-params";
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

// The most chunks per retrieval channel the list is ranked from, and with
// that the most results it can hold. A query with more matches has an
// incomplete list, and requests past its end run fresh searches.
const SEARCH_SESSION_CANDIDATE_LIMIT = 1000;
const FIRST_PAGE_CANDIDATE_LIMIT = 512;
const SESSION_BUILD_WAIT_MS = 12_000;
// Result cards show at most this many matched snippets.
export const MAX_STREAM_RESULT_CHUNK_MATCHES = 3;
const SEARCH_SESSION_CHUNK_MATCHES_PER_RESULT = MAX_STREAM_RESULT_CHUNK_MATCHES;
// Keep cached pre-warmed page payloads bounded to one page of compact cards.
const MAX_PREWARMED_HYDRATED_PAGE_RESULTS = 30;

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

/**
 * Picks a visible page from a ranked list whose ranking did not check the
 * library. The saved-only page lookup is the membership check: a candidate
 * it does not return is no longer saved, and the next candidates take its
 * slot. It looks one saved candidate past the page to tell whether more
 * follow.
 */
async function selectSavedLibraryPage(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  candidateIds: string[];
  limit: number;
  resultContentIdsByResultId: Record<string, string>;
  compact: boolean;
}): Promise<{
  resultIds: string[];
  entities: ContentEntity[];
  consumedCandidateCount: number;
  hasMoreCandidates: boolean;
}> {
  const resultIds: string[] = [];
  const entities: ContentEntity[] = [];
  let cursor = 0;
  let consumed = 0;
  let hasMoreCandidates = false;
  // Keep each lookup within the result limit of the page hydration RPC.
  const batchSize = Math.min(params.limit + 1, 1000);
  while (!hasMoreCandidates && cursor < params.candidateIds.length) {
    const batch = params.candidateIds.slice(cursor, cursor + batchSize);
    const contentIds = batch.map((resultId) => {
      const contentId = params.resultContentIdsByResultId[resultId];
      if (!contentId) {
        throw new Error(
          `Missing content ID for ranked search result ${resultId}`,
        );
      }
      return contentId;
    });
    const savedByContentId = new Map<string, ContentEntity>();
    for (const entity of await params.deps.storage.search.getRankedPageEntities(
      params.userId,
      contentIds,
      params.compact,
    )) {
      const contentId = getContentEntityValue(entity, "contentId");
      savedByContentId.set(
        typeof contentId === "string" ? contentId : entity.id,
        entity,
      );
    }
    for (const [index, resultId] of batch.entries()) {
      const entity = savedByContentId.get(contentIds[index]);
      if (!entity) continue;
      if (resultIds.length === params.limit) {
        hasMoreCandidates = true;
        break;
      }
      resultIds.push(resultId);
      entities.push(entity);
      consumed = cursor + index + 1;
    }
    cursor += batch.length;
  }
  if (!hasMoreCandidates) consumed = cursor;
  return {
    resultIds,
    entities,
    consumedCandidateCount: consumed,
    hasMoreCandidates,
  };
}

export async function hydrateRankedSearchPage(params: {
  includeSocialBacklinks?: boolean;
  compactCards?: boolean;
  deps: FunctionHandlerDeps;
  userId: string;
  resultIds: string[];
  resultContentIdsByResultId: Record<string, string>;
  resultTypesByResultId: Record<string, PersistedContentEntityType>;
  retrievalMode: SearchRetrievalDebug["retrievalMode"];
  projection: SearchResultProjection;
  searchParams: PreparedSearchRequest["searchParams"];
  includeNotes?: SearchIncludeNotesOption;
  chunkMatches: SearchChunkMatch[];
  /** The page's saved entities, from `selectSavedLibraryPage`. */
  savedLibraryEntities?: ContentEntity[];
}): Promise<SearchExecutionResult> {
  const contentEntityIds = params.resultIds.map((resultId) => {
    const contentEntityId = params.resultContentIdsByResultId[resultId];
    if (!contentEntityId) {
      throw new Error(
        `Missing content ID for ranked search result ${resultId}`,
      );
    }
    return contentEntityId;
  });
  const resultTypes = params.resultIds.map((resultId) => {
    const resultType = params.resultTypesByResultId[resultId];
    if (!resultType) {
      throw new Error(
        `Missing content type for ranked search result ${resultId}`,
      );
    }
    return resultType;
  });
  if (params.resultIds.length === 0) {
    return {
      results: [],
      extraEntities: [],
      referencedEntities: [],
      referencedTags: [],
      referencesByContentEntityId: {},
      chunkMatches: [],
      resultScores: [],
    };
  }

  const normalizedIncludeNotes = normalizeIncludeNotesOption(
    params.includeNotes,
  );
  const wantsNotes =
    normalizedIncludeNotes.personal || normalizedIncludeNotes.social;
  const originalFilters = params.searchParams.filters;
  const hasDirectContentEntityScope =
    (originalFilters.contentEntityIds?.length ?? 0) > 0;
  const hasSourceSpecificFilters =
    (originalFilters.viewIds?.length ?? 0) > 0 ||
    originalFilters.scopeExpression != null ||
    (originalFilters.includeUserLibrary === false &&
      !hasDirectContentEntityScope);
  const visibleResultIds = new Set(params.resultIds);
  const sortReferencesById = <T extends { id: string }>(references: T[]) =>
    [...references].sort((left, right) => {
      if (left.id < right.id) {
        return -1;
      }
      if (left.id > right.id) {
        return 1;
      }
      return 0;
    });

  const libraryHydrated =
    params.savedLibraryEntities ??
    (await params.deps.storage.search.getRankedPageEntities(
      params.userId,
      contentEntityIds,
      usesCompactPageEntities(params.compactCards, params.projection),
    ));
  const hydratedByContentId = new Map<string, ContentEntity>();
  for (const result of libraryHydrated) {
    const hydratedContentId = getContentEntityValue(result, "contentId");
    hydratedByContentId.set(
      typeof hydratedContentId === "string" ? hydratedContentId : result.id,
      result,
    );
  }

  const missingContentEntityIds = [
    ...new Set(
      contentEntityIds.filter(
        (contentEntityId) => !hydratedByContentId.has(contentEntityId),
      ),
    ),
  ];
  // A membership-checked page holds saved entities only. The direct lookup
  // could return content that is readable but no longer saved.
  if (missingContentEntityIds.length > 0 && params.savedLibraryEntities) {
    throw new Error(
      "A membership-checked search page is missing a selected result",
    );
  }
  if (missingContentEntityIds.length > 0) {
    const directlyHydrated =
      await params.deps.storage.pageInteractions.getDirectContentEntitiesByIds(
        missingContentEntityIds,
        { user_id: params.userId, includeTags: true },
      );
    for (const result of directlyHydrated) {
      hydratedByContentId.set(result.id, result);
    }
  }

  const stillMissingContentIds = [
    ...new Set(
      contentEntityIds.filter(
        (contentEntityId) => !hydratedByContentId.has(contentEntityId),
      ),
    ),
  ];

  if (stillMissingContentIds.length > 0) {
    if (!hasSourceSpecificFilters) {
      throw new Error(
        "Visible search page entity hydration did not return every ranked candidate",
      );
    }

    // Use the source-scoped lookup when direct hydration misses candidates.
    // Pass noQuery: true to hydrate them without rerunning retrieval.
    const prepared: PreparedSearchRequest = {
      userId: params.userId,
      searchMode: "hybrid",
      offset: 0,
      limit: params.resultIds.length,
      projection: params.projection,
      searchParams: {
        ...params.searchParams,
        compiledSearchPlan: undefined,
        filters: {
          ...params.searchParams.filters,
          contentEntityIds,
        },
        offset: 0,
        limit: params.resultIds.length,
      },
    };
    const hydrated = await executeHybridSearchRpcDirect(prepared, params.deps, {
      includeNotes: params.includeNotes,
      noQuery: true,
    });
    const hydratedById = new Map<string, SearchResultEntity>();
    for (const result of hydrated.results) {
      hydratedById.set(result.id, result);
      const hydratedContentId = getContentEntityValue(result, "contentId");
      if (typeof hydratedContentId === "string") {
        hydratedById.set(hydratedContentId, result);
      }
    }
    const orderedResults: SearchResultEntity[] = [];
    const missingResultIds: string[] = [];
    for (let index = 0; index < params.resultIds.length; index += 1) {
      const resultId = params.resultIds[index];
      const contentId = contentEntityIds[index];
      const rpcResult =
        hydratedById.get(resultId) ?? hydratedById.get(contentId);
      if (rpcResult) {
        orderedResults.push(
          rpcResult.id === resultId
            ? rpcResult
            : ({
                ...rpcResult,
                id: resultId,
                contentId,
              } as unknown as SearchResultEntity),
        );
        continue;
      }
      const directEntity = hydratedByContentId.get(contentId);
      if (directEntity) {
        const projected = projectContentEntity(
          {
            ...directEntity,
            id: resultId,
            contentId,
          } as unknown as ContentEntity,
          params.projection,
        );
        orderedResults.push(projected as unknown as SearchResultEntity);
        continue;
      }
      missingResultIds.push(resultId);
    }
    if (missingResultIds.length > 0) {
      throw new Error(
        `Visible search page hydration missed ${missingResultIds.length} ranked candidates: ${missingResultIds.slice(0, 5).join(", ")}`,
      );
    }

    return {
      ...hydrated,
      results: orderedResults,
      extraEntities: [],
      referencedEntities: sortReferencesById(hydrated.referencedEntities),
      referencedTags: sortReferencesById(hydrated.referencedTags),
      chunkMatches: params.chunkMatches.filter((match) =>
        visibleResultIds.has(match.resultId),
      ),
    };
  }

  const orderedResults: SearchResultEntity[] = [];
  const annotationEntries: Array<{
    resultId: string;
    contentEntityId: string;
  }> = [];
  const nonAnnotationEntries: Array<{
    resultId: string;
    contentEntityId: string;
  }> = [];
  const resultTagIdSet = new Set<string>();
  const socialTargets = new Map<string, string>();

  for (let index = 0; index < params.resultIds.length; index += 1) {
    const resultId = params.resultIds[index];
    const contentId = contentEntityIds[index];
    const resultType = resultTypes[index];
    const rawEntity = hydratedByContentId.get(contentId);
    if (!rawEntity) {
      throw new Error(
        "Visible search page entity hydration did not return every ranked candidate",
      );
    }

    if (Array.isArray(rawEntity.tag_ids)) {
      for (const tagId of rawEntity.tag_ids) {
        if (typeof tagId === "string" && tagId.length > 0) {
          resultTagIdSet.add(tagId);
        }
      }
    }

    if (resultType === "annotation" || rawEntity.type === "annotation") {
      annotationEntries.push({
        resultId,
        contentEntityId: contentId,
      });
    } else {
      nonAnnotationEntries.push({
        resultId,
        contentEntityId: contentId,
      });
    }

    const projectedEntity = projectContentEntity(
      {
        ...collectSocialTarget(rawEntity, socialTargets, contentId, resultId),
        id: resultId,
        contentId,
      } as unknown as ContentEntity,
      params.projection,
    );
    orderedResults.push(projectedEntity as unknown as SearchResultEntity);
  }

  const resultTagIds = [...resultTagIdSet];
  const [annotationReferences, noteReferences, referencedTags, backlinks] =
    await Promise.all([
      annotationEntries.length > 0
        ? params.deps.storage.pageInteractions.loadDirectSearchAnnotationReferences(
            {
              annotations: annotationEntries,
              user_id: params.userId,
              projection: params.projection,
            },
          )
        : Promise.resolve({
            referencedEntities: [] as ContentEntity[],
            referencesByContentEntityId: {} as NonNullable<
              ContentReferences["referencesByContentEntityId"]
            >,
          }),
      wantsNotes && nonAnnotationEntries.length > 0
        ? params.deps.storage.pageInteractions.loadDirectSearchResultNoteReferences(
            {
              results: nonAnnotationEntries,
              user_id: params.userId,
              includeNotes: normalizeIncludeNotesForRpc(params.includeNotes),
              projection: params.projection,
            },
          )
        : Promise.resolve({
            referencedEntities: [] as ContentEntity[],
            referencesByContentEntityId: {} as NonNullable<
              ContentReferences["referencesByContentEntityId"]
            >,
          }),
      resultTagIds.length > 0
        ? params.deps.storage.pageInteractions.getTagEntities(resultTagIds, {
            user_id: params.userId,
          })
        : Promise.resolve([] as TagEntity[]),
      params.includeSocialBacklinks && socialTargets.size
        ? params.deps.storage.search.getSocialBacklinks(
            params.userId,
            socialTargets,
            params.projection,
          )
        : undefined,
    ]);

  const referencedEntitiesById = new Map<string, ContentEntity>();
  for (const entity of backlinks?.referencedEntities ?? []) {
    referencedEntitiesById.set(entity.id, entity);
  }
  for (const entity of annotationReferences.referencedEntities) {
    referencedEntitiesById.set(entity.id, entity);
  }
  for (const entity of noteReferences.referencedEntities) {
    referencedEntitiesById.set(entity.id, entity);
  }

  const referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  > = {};
  for (const source of [
    annotationReferences.referencesByContentEntityId,
    noteReferences.referencesByContentEntityId,
    backlinks?.referencesByContentEntityId ?? {},
  ]) {
    for (const [resultId, refs] of Object.entries(source)) {
      const existing = referencesByContentEntityId[resultId];
      if (!existing) {
        referencesByContentEntityId[resultId] = {
          contentEntityIds: mergeContentEntityReferences(
            undefined,
            refs.contentEntityIds,
          ),
          tagIds: [...refs.tagIds],
        };
        continue;
      }
      referencesByContentEntityId[resultId] = {
        contentEntityIds: mergeContentEntityReferences(
          existing.contentEntityIds,
          refs.contentEntityIds,
        ),
        tagIds: [...new Set([...existing.tagIds, ...refs.tagIds])],
      };
    }
  }

  return {
    results: orderedResults,
    extraEntities: [],
    referencedEntities: sortReferencesById([
      ...referencedEntitiesById.values(),
    ]),
    referencedTags: sortReferencesById(referencedTags),
    referencesByContentEntityId,
    chunkMatches: params.chunkMatches.filter((match) =>
      visibleResultIds.has(match.resultId),
    ),
    resultScores: [],
  };
}

function getPrimaryChunkContextsByResultId(
  chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId,
): SearchContentRawOutput["chunkContextsByResultId"] {
  return Object.fromEntries(
    Object.entries(chunkMatchContextsByResultId).flatMap(
      ([resultId, contexts]) =>
        contexts?.[0] != null ? [[resultId, contexts[0]]] : [],
    ),
  );
}

const resolveRequestedSearchProjection = (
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
async function hydrateSessionPage(
  params: SessionPageInput,
): Promise<HydratedPageEntry> {
  const compactCards = params.compactCards && params.includeChunkContext;
  const savedLibraryPage =
    params.pageLimit != null
      ? await selectSavedLibraryPage({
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
  const [hydratedPage, rawChunkMatchContextsByResultId] = await Promise.all([
    hydrateRankedSearchPage({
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
      ? params.deps.storage.pageInteractions.getSearchChunkMatchContexts({
          matches: pagedChunkMatches,
          neighborRadius: 0,
        })
      : Promise.resolve<SearchChunkMatchContextsByResultId>({}),
  ]);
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
}

function sessionPageKey(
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

function getSessionPage(
  entry: MemorySearchSession,
  params: SessionPageInput,
): Promise<HydratedPageEntry> {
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
    return Promise.resolve(cached);
  }
  const promise = hydrateSessionPage(params);
  params.deps.searchWorkflow.searchSessionStore.setPage(entry, key, promise);
  return promise;
}

function scheduleNextPage(
  params: SessionPageInput & {
    entry: MemorySearchSession;
    onBuild?: (build: () => Promise<void>) => void;
  },
) {
  if (
    params.pageLimit != null ||
    !params.resultIds.length ||
    params.resultIds.length > MAX_PREWARMED_HYDRATED_PAGE_RESULTS
  )
    return;
  params.onBuild?.(async () => {
    if (!params.deps.searchWorkflow.searchSessionStore.isCurrent(params.entry))
      return;
    try {
      await getSessionPage(params.entry, params);
    } catch (error) {
      params.deps.services.backendSentry.captureException(error, {
        context: "search:session-page-prewarm",
      });
    }
  });
}

async function outputFromSession(params: {
  input: SearchFlowInput;
  deps: FunctionHandlerDeps;
  session: SearchSessionRankedList;
  ids: string[];
  offset: number;
  limit: number;
  compactCards: boolean;
  onBuild?: (build: () => Promise<void>) => void;
}): Promise<SearchContentRawOutput> {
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
    pageLimit,
    includeChunkContext: params.input.includeChunkContext === true,
    compactCards: params.compactCards,
    projection: resolveRequestedSearchProjection(params.input),
  };
  const page = await getSessionPage(entry, {
    ...hydration,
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
}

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

/** Whether a request filters its query's results beyond the list's scope. */
const hasSearchSessionNarrowingFilters = (
  input: SearchFlowInput,
  baseInput: SearchFlowInput,
): boolean =>
  JSON.stringify(input.scopeExpression ?? null) !==
    JSON.stringify(baseInput.scopeExpression ?? null) ||
  Boolean(input.tagName || input.tagId || input.tag) ||
  (input.tag_ids?.length ?? 0) > 0 ||
  (input.contentTypes?.length ?? 0) > 0 ||
  (input.siteDomains?.length ?? 0) > 0 ||
  (input.namedEntityIds?.length ?? 0) > 0 ||
  input.dateFrom != null ||
  input.dateTo != null ||
  input.timeRange?.start != null ||
  input.timeRange?.end != null;

const prepareSearchSessionFilters = async (params: {
  input: SearchFlowInput;
  deps: FunctionHandlerDeps;
  userId: string;
}): Promise<PreparedSearchRequest["searchParams"]["filters"]> =>
  (
    await new SearchRequestPreparationLogic({
      userId: params.userId,
      getTagIdsByName: (resolvedUserId, tagNames) =>
        params.deps.storage.pageInteractions.getTagIdsByName(
          resolvedUserId,
          tagNames,
        ),
    }).prepareSearchRequestBase(params.input)
  ).searchParams.filters;

/**
 * The content that passes a request's filters, from the same scope
 * resolution that a fresh search of the request would use.
 */
const loadSearchScopeContentIds = async (params: {
  input: SearchFlowInput;
  deps: FunctionHandlerDeps;
  userId: string;
  listContentIds: string[];
}): Promise<Set<string>> => {
  const authContext = getDirectRpcAuthContext(params.deps);
  let filters = await prepareSearchSessionFilters(params);
  // Only the list's own content can pass, so the filters are checked
  // against that content alone and not against the whole library.
  let contentEntityIds = params.listContentIds;
  if ((filters.namedEntityIds?.length ?? 0) > 0) {
    const namedEntityContentIds = new Set(
      await getRequestScopedPageInteractionsStorage(
        params.deps,
      ).resolveNamedEntityScopedContentEntityIds({
        user_id: params.userId,
        filters,
        withinContentEntityIds: params.listContentIds,
      }),
    );
    contentEntityIds = contentEntityIds.filter((contentId) =>
      namedEntityContentIds.has(contentId),
    );
  }
  if (contentEntityIds.length === 0) {
    return new Set();
  }
  filters = await params.deps.searchWorkflow.resolveSearchFilterViewKeywords({
    userId: params.userId,
    filters: {
      ...filters,
      // contentEntityIdsOnly ignores viewIds in SQL; avoid resolving them.
      viewIds: [],
      contentEntityIds,
      includeUserLibrary: false,
    },
  });
  const scope = compileQdrantSearchScope(
    await params.deps.services.search.executeSearchRpc({
      apiUrl: getSearchRouting(params.deps).restUrl,
      rpcName: "qdrant_search_content_scope_v1",
      apiKey: authContext.apiKey,
      authorizationHeader: authContext.authorizationHeader,
      payload: {
        p_search_params: {
          p_user_id: params.userId,
          ...buildSearchFilterRpcParams(filters),
          // The scope starts from the list's content alone, so a
          // tag filter does not collect every item of the tag.
          p_ranking_config: {
            siteDomains: filters.siteDomains,
            contentEntityIdsOnly: true,
          },
        },
      },
    }),
  );

  return new Set(scope.contentIds);
};

/**
 * Answers a request from the ranked result list of its query, when a recent
 * search stored one that covers the request.
 */
async function sessionView(params: {
  input: SearchFlowInput;
  baseInput: SearchFlowInput;
  deps: FunctionHandlerDeps;
  userId: string;
  session: SearchSessionRankedList;
  signature: string;
  memoize: boolean;
}) {
  const { session, signature } = params;
  const cache = params.memoize ? session.entry.filteredViews : undefined;
  const cached = cache?.get(signature);
  if (cached) return cached;
  let eligibleContentIds: Set<string> | undefined;
  if (hasSearchSessionNarrowingFilters(params.input, params.baseInput)) {
    const pureContentTypeNarrowingTypes = resolvePureContentTypeNarrowingTypes({
      input: params.input,
      baseInput: params.baseInput,
    });
    if (pureContentTypeNarrowingTypes) {
      eligibleContentIds = resolveEligibleContentIdsFromResultTypes({
        contentIdByResultId: session.payload.resultContentIdsByResultId,
        resultTypesByResultId: session.payload.resultTypesByResultId,
        allowedContentTypes: pureContentTypeNarrowingTypes,
      });
    }
    if (eligibleContentIds == null) {
      eligibleContentIds = await loadSearchScopeContentIds({
        input: params.input,
        deps: params.deps,
        userId: params.userId,
        listContentIds: [
          ...new Set(Object.values(session.payload.resultContentIdsByResultId)),
        ],
      });
    }
  }
  const view = resolveSearchSessionView({
    rankedResultIds: session.payload.baseResultIds,
    contentIdByResultId: session.payload.resultContentIdsByResultId,
    eligibleContentIds,
    shownFirstPageResultIds:
      session.payload.originRequestHash === signature
        ? session.payload.originFirstPageResultIds
        : undefined,
  });
  const result = { ids: view, eligibleContentIds };
  if (cache && session.entry.filteredViews === cache) {
    cache.set(signature, result);
    params.deps.searchWorkflow.searchSessionStore.resize(session.entry);
  }
  return result;
}

const hasQueryDerivedSearchFilters = (
  searchFilters: PreparedSearchRequest["searchParams"]["filters"],
  requestFilters: PreparedSearchRequest["searchParams"]["filters"],
): boolean =>
  searchFilters.mediaIntent != null ||
  JSON.stringify(searchFilters.contentTypes) !==
    JSON.stringify(requestFilters.contentTypes) ||
  JSON.stringify(searchFilters.timeRange) !==
    JSON.stringify(requestFilters.timeRange);

type ExecutedSearch = Awaited<ReturnType<typeof executePreparedSearch>>;

function buildSessionPayload(params: {
  input: SearchFlowInput;
  prepared: PreparedSearchRequest;
  listSearch: ExecutedSearch;
  ranked: Awaited<ReturnType<typeof applyPostRetrievalRanking>>;
  retrievalTiming?: SearchRetrievalTiming;
  libraryChangeMarker?: string;
  signature: string;
  firstPage?: {
    executedSearch: ExecutedSearch;
    results: SearchResultEntity[];
  };
}): SearchSessionSnapshotPayloadV2 {
  const { listSearch, ranked, retrievalTiming } = params;
  // The search whose query plan and rewrite outcome the list keeps.
  const originSearch = params.firstPage?.executedSearch ?? listSearch;
  const executedParams = originSearch.executedSearchParams;
  const resultContentIdsByResultId: Record<string, string> = {};
  const resultTypesByResultId: Record<string, PersistedContentEntityType> = {};
  const addResult = (result: ContentEntity): boolean => {
    const contentId = getContentEntityValue(result, "contentId");
    if (
      typeof contentId !== "string" ||
      !isPersistedContentEntityType(result.type)
    ) {
      return false;
    }
    resultContentIdsByResultId[result.id] = contentId;
    resultTypesByResultId[result.id] = result.type;
    return true;
  };
  for (const result of ranked.results) {
    if (!addResult(result)) {
      throw new Error("Ranked result list holds an invalid result");
    }
  }
  const rankedResultIds = new Set(ranked.results.map((result) => result.id));
  // The first page came from a smaller candidate pool. Its results stay
  // first for its own later pages, also when the full ranking orders them
  // differently or does not hold them.
  const firstPageResultIds = params.firstPage?.results
    .filter((result) => rankedResultIds.has(result.id) || addResult(result))
    .map((result) => result.id);
  const firstPageOnlyResultIds = new Set(
    (firstPageResultIds ?? []).filter(
      (resultId) => !rankedResultIds.has(resultId),
    ),
  );
  const chunkMatchCountByResultId = new Map<string, number>();
  const chunkMatches = [
    ...listSearch.chunkMatches,
    ...(params.firstPage?.executedSearch.chunkMatches ?? []).filter((match) =>
      firstPageOnlyResultIds.has(match.resultId),
    ),
  ].filter((match) => {
    const count = (chunkMatchCountByResultId.get(match.resultId) ?? 0) + 1;
    chunkMatchCountByResultId.set(match.resultId, count);
    return count <= SEARCH_SESSION_CHUNK_MATCHES_PER_RESULT;
  });
  const semanticQueryText =
    executedParams.compiledSearchPlan?.semanticQueryText?.trim();

  return {
    version: SEARCH_SESSION_PAYLOAD_V2,
    baseResultIds: ranked.results.map((result) => result.id),
    resultContentIdsByResultId,
    resultTypesByResultId,
    resultScores: [],
    chunkMatches,
    hydration: {
      retrievalMode: listSearch.retrievalDebug.retrievalMode,
      projection: params.prepared.projection,
      searchParams: listSearch.executedSearchParams,
      includeNotes: params.input.includeNotes,
    },
    libraryChangeMarker: params.libraryChangeMarker,
    ...(listSearch.pageMembershipCheckApplied
      ? { pageMembershipCheck: true }
      : {}),
    listComplete:
      retrievalTiming != null &&
      retrievalTiming.candidateLimit > 0 &&
      retrievalTiming.moreCandidates === false &&
      retrievalTiming.results < listSearch.executedSearchParams.limit,
    ...(firstPageResultIds
      ? {
          originRequestHash: params.signature,
          originFirstPageResultIds: firstPageResultIds,
        }
      : {}),
    ...(listSearch.executedSearchParams.queryEmbedding && semanticQueryText
      ? {
          queryEmbeddingText: semanticQueryText,
          queryEmbeddingModel: EMBED_MODEL,
        }
      : {}),
    searchRewriteStatus: originSearch.searchRewriteStatus,
    searchRewriteWarning: originSearch.searchRewriteWarning,
    searchQualityWarning: originSearch.searchQualityWarning,
  };
}

async function executeSessionPool(
  prepared: PreparedSearchRequest,
  deps: FunctionHandlerDeps,
  input: SearchFlowInput,
  limit: number,
  pageMembershipCheck: boolean,
) {
  let timing: SearchRetrievalTiming | undefined;
  const search = await executePreparedSearch(
    {
      ...prepared,
      offset: 0,
      limit,
      searchParams: { ...prepared.searchParams, offset: 0, limit },
    },
    deps,
    {
      includeExtraEntities: false,
      includeNotes: input.includeNotes,
      rankingOnly: true,
      rankingCandidateLimit: limit,
      pageMembershipCheck,
      onRetrievalTiming: (value) => {
        timing = value;
      },
    },
  );
  if (!search.rankingOnlyApplied)
    throw new Error("Session retrieval did not return ranked candidates");
  const ranked = await applyPostRetrievalRanking({
    query: input.query,
    executedSearch: search,
  });
  return { search, ranked, timing };
}

async function applyPostRetrievalRanking(params: {
  query?: string;
  sortBy?: SearchFlowInput["sortBy"];
  executedSearch: Awaited<ReturnType<typeof executePreparedSearch>>;
}) {
  const { executedSearch } = params;
  const postRetrievalRankingStartedAt = Date.now();
  const prePaginationCoverageConfig =
    executedSearch.prePaginationCoverageConfig;
  const coverageBoost = prePaginationCoverageConfig
    ? {
        results: executedSearch.results,
        diagnostic: {
          source: "sql_pre_pagination" as const,
          queryTerms: prePaginationCoverageConfig.internalCoverageTerms,
          applied: true,
          results: [],
        },
      }
    : shouldApplyLexicalTermCoverageBoost({
          matchMode: executedSearch.retrievalDebug.executedQuery.matchMode,
          sortBy: params.sortBy,
          rewriteClassification:
            executedSearch.retrievalDebug.searchRewrite?.decision
              ?.classification,
        })
      ? await applyLexicalTermCoverageBoostWithDiagnostic({
          query: executedSearch.retrievalDebug.executedQuery.text,
          results: executedSearch.results,
          coverageEvidenceByResultId:
            executedSearch.lexicalCoverageEvidenceByResultId,
          resultScores: executedSearch.retrievalDebug.resultScores,
        })
      : {
          results: executedSearch.results,
          diagnostic: {
            queryTerms: [],
            applied: false,
            results: [],
          },
        };
  executedSearch.retrievalDebug.lexicalTermCoverageBoost =
    coverageBoost.diagnostic;
  if (executedSearch.retrievalDebug.timings) {
    executedSearch.retrievalDebug.timings.postRetrievalRankingMs =
      Date.now() - postRetrievalRankingStartedAt;
  }

  return {
    results: coverageBoost.results,
    resultScores: executedSearch.retrievalDebug.resultScores,
  };
}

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
