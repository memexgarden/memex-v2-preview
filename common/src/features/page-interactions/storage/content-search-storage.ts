import {
  readDatabase,
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type {
  SearchEntitiesFilters,
  SearchAnchorEmbedding,
  SearchAnchorGroup,
  SearchPhraseGroup,
  SearchQueryTextMatchMode,
  SearchRewriteClassification,
} from "@app/common/features/search/types";
import {
  canonicalizeSearchFilters,
  buildSearchRetrievalRpcPayload,
} from "@app/common/features/core/utils/search/search-retrieval-rpc-payload";
import { getNowIso } from "@app/common/features/core/database/database-helpers";
import {
  toCommonJson,
  asContentEntity,
} from "@app/common/features/core/utils/content/content-entity-row-normalization";
import {
  resolveNamedEntityScopedContentEntityIds,
  type DynamicDatabaseRpc,
} from "./named-entity-storage";
import type { NamedEntityRetrievalPlan } from "@app/common/features/named-entities/types";
import type {
  TagEntity,
  ContentEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import type { SearchRetrievalExecutor } from "../types";
import type {
  SearchChunkMatchContext,
  SearchIncludeNotesOption,
  SearchRankingDebug,
  SearchRetrievalDebugResultScore,
} from "@app/common/features/cloud-functions/services/types";
import {
  SearchResultProjection,
  projectContentEntity,
} from "@app/common/features/core/utils/search/search-result-projection";
import { isNonEmptyString } from "@app/common/features/core/utils/is-non-empty-string";
import {
  isAnnotationContentTypeFilterWithSelectedRoots,
  filterSearchResultsForSelectedAnnotationRootTypes,
} from "../utils/annotation-root-type-filter";
import {
  takeLibraryBrowseCursor,
  mapHybridSearchRowsToContentEntities,
} from "@app/common/features/core/utils/search/hybrid-search-row-mapping";
import { HybridSearchRow } from "../utils/types";
import { attachCanonicalTagsToEntities } from "./content-entity-query-storage";
import {
  loadSearchExtraEntities,
  type SearchExtraEntitiesResult,
} from "./search-related-annotation-storage";

/**
 * Returns named entity IDs in the scope defined by the user's search filters.
 */
export async function getScopedNamedEntityIds(
  db: CommonDataClient,
  params: {
    userId: string;
    filters: SearchEntitiesFilters;
  },
  read?: StorageReadOptions,
): Promise<string[]> {
  read?.signal?.throwIfAborted();
  const filters = await resolveCanonicalSearchFilters(
    db,
    {
      userId: params.userId,
      filters: params.filters,
    },
    read,
  );
  const storage = db as typeof db & {
    rpc: DynamicDatabaseRpc;
  };
  const data = await readDatabase(read, () =>
    storage.rpc("get_scoped_named_entity_ids", {
      p_search_params: toCommonJson({
        p_user_id: params.userId,
        p_view_ids: filters?.viewIds ?? [],
        p_include_user_library: filters?.includeUserLibrary,
        p_scope_expression: filters?.scopeExpression,
        p_tag_ids: filters?.tag_ids ?? [],
        p_tag_match_strategy: filters?.tagMatchStrategy ?? "AND",
        p_content_types: filters?.contentTypes ?? [],
        p_content_entity_ids: filters?.contentEntityIds ?? [],
        p_time_start: filters?.timeRange?.start
          ? getNowIso(filters.timeRange.start)
          : undefined,
        p_time_end: filters?.timeRange?.end
          ? getNowIso(filters.timeRange.end)
          : undefined,
        p_date_basis: filters?.dateBasis ?? "saved",
      }),
    }),
  );
  return ((data ?? []) as Array<{ named_entity_id: string }>).map(
    (row) => row.named_entity_id,
  );
}

export async function getNamedEntityQueryCandidates(
  db: CommonDataClient,
  params: {
    userId: string;
    filters: SearchEntitiesFilters;
    candidates: Array<{
      key: string;
      named_entity_id: string;
      matched_alias: string;
      match_method: "exact" | "prefix" | "fuzzy";
      similarity: number;
    }>;
  },
  read?: StorageReadOptions,
) {
  read?.signal?.throwIfAborted();
  if (params.candidates.length === 0) {
    return [];
  }
  const filters = await resolveCanonicalSearchFilters(
    db,
    {
      userId: params.userId,
      filters: params.filters,
    },
    read,
  );
  const data = await readDatabase(read, () =>
    db.rpc("search_named_entity_query_candidates", {
      p_mentions: toCommonJson(params.candidates),
      p_search_params: toCommonJson({
        p_user_id: params.userId,
        p_view_ids: filters?.viewIds ?? [],
        p_include_user_library: filters?.includeUserLibrary,
        p_scope_expression: filters?.scopeExpression,
        p_tag_ids: filters?.tag_ids ?? [],
        p_tag_match_strategy: filters?.tagMatchStrategy ?? "AND",
        p_content_types: filters?.contentTypes ?? [],
        p_content_entity_ids: filters?.contentEntityIds ?? [],
        p_time_start: filters?.timeRange?.start
          ? getNowIso(filters.timeRange.start)
          : undefined,
        p_time_end: filters?.timeRange?.end
          ? getNowIso(filters.timeRange.end)
          : undefined,
        p_date_basis: filters?.dateBasis ?? "saved",
      }),
    }),
  );
  return data ?? [];
}

async function resolveCanonicalSearchFilters(
  db: CommonDataClient,
  params: {
    userId: string;
    filters?: SearchEntitiesFilters;
  },
  read?: StorageReadOptions,
): Promise<SearchEntitiesFilters | undefined> {
  read?.signal?.throwIfAborted();
  if (!params.filters) {
    return undefined;
  }
  return canonicalizeSearchFilters(
    params.filters,
    await resolveNamedEntityScopedContentEntityIds(
      db,
      {
        user_id: params.userId,
        filters: params.filters,
      },
      read,
    ),
  );
}

/**
 * Search result type that includes the entity plus search scores.
 * Each entry returned by hybridSearchWithScores has this type.
 */
export interface HybridSearchResult<T extends ContentEntity = ContentEntity> {
  entity: T;
  fts_score: number;
  vector_score: number;
  matched_source_content_id: string | null;
  content_entity_id: string | null;
}

export type SearchRetrievalDeps = {
  db: CommonDataClient;
  searchRetrievalExecutor?: SearchRetrievalExecutor;
};

async function executeSearchRetrievalRpc(
  deps: SearchRetrievalDeps,
  rpcName: "lexical_search_v2" | "hybrid_search_v2",
  payload: Parameters<SearchRetrievalExecutor>[0]["payload"] & {
    p_user_id: string;
  },
  read?: StorageReadOptions,
): Promise<{ data: unknown; error: unknown }> {
  read?.signal?.throwIfAborted();
  const { searchRetrievalExecutor } = deps;
  if (searchRetrievalExecutor) {
    return {
      data: await readStorage(read, () =>
        searchRetrievalExecutor({ rpcName, payload }),
      ),
      error: null,
    };
  }
  return readStorage(read, () => deps.db.rpc(rpcName, payload));
}

export async function lexicalSearch(
  deps: SearchRetrievalDeps,
  params: {
    queryText?: string;
    enableExperimentalCoverageRanking?: boolean;
    peopleSearchTerms?: string[];
    queryTextMatchMode?: SearchQueryTextMatchMode;
    strictIntentApplied?: boolean;
    rewriteClassification?: SearchRewriteClassification;
    anchorGroups?: SearchAnchorGroup[];
    phraseGroups?: SearchPhraseGroup[];
    filters?: SearchEntitiesFilters;
    offset?: number;
    limit?: number;
    relevanceThreshold?: number;
    user_id: string;
  },
  options?: {
    user_id?: string;
    projection?: SearchResultProjection;
    includeExtraEntities?: boolean;
    includeNotes?: SearchIncludeNotesOption;
    libraryBrowseCursor?: string | null;
    streamBrowseDetails?: boolean;
  },
  read?: StorageReadOptions,
): Promise<{
  results: ContentEntity[];
  nextLibraryBrowseCursor?: string;
  extraEntities: ContentEntity[];
  referencedEntities: ContentEntity[];
  referencedTags: TagEntity[];
  referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
  chunkMatches: Array<{
    resultId: string;
    contentEntityId: string;
    sourceContentEntityId: string;
    evidenceScore?: number;
    contributionScore?: number;
  }>;
  exactChunkMatchesByResultId: Record<string, SearchChunkMatchContext[]>;
}> {
  read?.signal?.throwIfAborted();
  const searchFilters = await resolveCanonicalSearchFilters(
    deps.db,
    {
      userId: params.user_id,
      filters: params.filters,
    },
    read,
  );
  const rpcPayload = buildSearchRetrievalRpcPayload(
    "lexical_search_v2",
    params,
    searchFilters,
    {
      includeNotes: options?.includeNotes,
      libraryBrowseCursor: options?.libraryBrowseCursor,
      streamBrowseDetails: options?.streamBrowseDetails,
    },
  );
  const { data, error } = await executeSearchRetrievalRpc(
    deps,
    "lexical_search_v2",
    rpcPayload,
    read,
  );

  if (error) {
    throw error;
  }

  const rows = (data ?? []) as HybridSearchRow[];
  const nextLibraryBrowseCursor =
    options?.libraryBrowseCursor !== undefined
      ? takeLibraryBrowseCursor(rows)
      : undefined;
  const mappedRows = mapHybridSearchRowsToContentEntities(
    rows,
    options?.projection,
  );
  let results = mappedRows.results;
  const { chunkMatches } = mappedRows;

  const selectedContentTypes = searchFilters?.contentTypes;
  const shouldFilterAnnotationResults =
    !options?.streamBrowseDetails &&
    isAnnotationContentTypeFilterWithSelectedRoots(selectedContentTypes);

  let searchExtraEntitiesResult: SearchExtraEntitiesResult | null = null;
  if (
    options?.includeExtraEntities !== false ||
    shouldFilterAnnotationResults
  ) {
    searchExtraEntitiesResult = await loadSearchExtraEntities(
      deps.db,
      {
        results,
        user_id: params.user_id,
      },
      {
        projection: options?.projection,
      },
      read,
    );
  }

  if (shouldFilterAnnotationResults && searchExtraEntitiesResult != null) {
    results = filterSearchResultsForSelectedAnnotationRootTypes({
      results,
      selectedRootContentTypes: new Set(
        selectedContentTypes.filter(
          (contentType) => contentType !== "annotation",
        ),
      ),
      extraEntities: searchExtraEntitiesResult.extraEntities,
      referencesByContentEntityId:
        searchExtraEntitiesResult.referencesByContentEntityId,
    });
  }

  if (options?.includeExtraEntities === false) {
    return {
      results,
      nextLibraryBrowseCursor,
      extraEntities: [],
      referencedEntities: mappedRows.referencedEntities,
      referencedTags: mappedRows.referencedTags,
      referencesByContentEntityId: mappedRows.referencesByContentEntityId,
      chunkMatches,
      exactChunkMatchesByResultId: mappedRows.exactChunkMatchesByResultId,
    };
  }

  return {
    results,
    nextLibraryBrowseCursor,
    extraEntities: searchExtraEntitiesResult?.extraEntities ?? [],
    referencedEntities: mappedRows.referencedEntities,
    referencedTags: mappedRows.referencedTags,
    referencesByContentEntityId: mappedRows.referencesByContentEntityId,
    chunkMatches,
    exactChunkMatchesByResultId: mappedRows.exactChunkMatchesByResultId,
  };
}

export async function hybridSearch(
  deps: SearchRetrievalDeps,
  params: {
    namedEntityRetrieval?: NamedEntityRetrievalPlan;
    queryEmbedding?: number[];
    queryText?: string;
    enableExperimentalCoverageRanking?: boolean;
    peopleSearchTerms?: string[];
    queryTextMatchMode?: SearchQueryTextMatchMode;
    strictIntentApplied?: boolean;
    rewriteClassification?: SearchRewriteClassification;
    anchorGroups?: SearchAnchorGroup[];
    phraseGroups?: SearchPhraseGroup[];
    anchorEmbeddings?: SearchAnchorEmbedding[];
    filters?: SearchEntitiesFilters;
    offset?: number;
    limit?: number;
    relevanceThreshold?: number;
    user_id: string;
  },
  options?: {
    user_id?: string;
    projection?: SearchResultProjection;
    includeExtraEntities?: boolean;
    includeNotes?: SearchIncludeNotesOption;
    libraryBrowseCursor?: string | null;
  },
  read?: StorageReadOptions,
): Promise<{
  results: ContentEntity[];
  nextLibraryBrowseCursor?: string;
  extraEntities: ContentEntity[];
  referencedEntities: ContentEntity[];
  referencedTags: TagEntity[];
  referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
  chunkMatches: Array<{
    resultId: string;
    contentEntityId: string;
    sourceContentEntityId: string;
    evidenceScore?: number;
    contributionScore?: number;
  }>;
  exactChunkMatchesByResultId: Record<string, SearchChunkMatchContext[]>;
  resultScores?: SearchRetrievalDebugResultScore[];
}> {
  read?.signal?.throwIfAborted();
  const searchFilters = await resolveCanonicalSearchFilters(
    deps.db,
    {
      userId: params.user_id,
      filters: params.filters,
    },
    read,
  );
  const { data, error } = await executeSearchRetrievalRpc(
    deps,
    "hybrid_search_v2",
    buildSearchRetrievalRpcPayload("hybrid_search_v2", params, searchFilters, {
      includeNotes: options?.includeNotes,
      libraryBrowseCursor: options?.libraryBrowseCursor,
    }),
    read,
  );

  if (error) {
    throw error;
  }

  const rows = (data ?? []) as HybridSearchRow[];
  const nextLibraryBrowseCursor =
    options?.libraryBrowseCursor !== undefined
      ? takeLibraryBrowseCursor(rows)
      : undefined;
  const mappedRows = mapHybridSearchRowsToContentEntities(
    rows,
    options?.projection,
  );
  let results = mappedRows.results;
  const { chunkMatches } = mappedRows;
  const seenScoreResultIds = new Set<string>();
  const resultScores: SearchRetrievalDebugResultScore[] = rows.flatMap(
    (row) => {
      const payload = row.payload;
      if (
        payload == null ||
        typeof payload !== "object" ||
        Array.isArray(payload) ||
        !isNonEmptyString(payload.id) ||
        seenScoreResultIds.has(payload.id)
      ) {
        return [];
      }
      seenScoreResultIds.add(payload.id);
      const ranking =
        payload.rankingDebug != null &&
        typeof payload.rankingDebug === "object" &&
        !Array.isArray(payload.rankingDebug)
          ? (payload.rankingDebug as SearchRankingDebug)
          : undefined;
      return [
        {
          resultId: payload.id,
          contentId: payload.id,
          ftsScore: row.fts_score ?? 0,
          vectorScore: row.vector_score ?? 0,
          ...(ranking ? { ranking } : {}),
        },
      ];
    },
  );

  const selectedContentTypes = searchFilters?.contentTypes;
  const shouldFilterAnnotationResults =
    isAnnotationContentTypeFilterWithSelectedRoots(selectedContentTypes);

  let searchExtraEntitiesResult: SearchExtraEntitiesResult | null = null;
  if (
    options?.includeExtraEntities !== false ||
    shouldFilterAnnotationResults
  ) {
    searchExtraEntitiesResult = await loadSearchExtraEntities(
      deps.db,
      {
        results,
        user_id: params.user_id,
      },
      {
        projection: options?.projection,
      },
      read,
    );
  }

  if (shouldFilterAnnotationResults && searchExtraEntitiesResult != null) {
    results = filterSearchResultsForSelectedAnnotationRootTypes({
      results,
      selectedRootContentTypes: new Set(
        selectedContentTypes.filter(
          (contentType) => contentType !== "annotation",
        ),
      ),
      extraEntities: searchExtraEntitiesResult.extraEntities,
      referencesByContentEntityId:
        searchExtraEntitiesResult.referencesByContentEntityId,
    });
  }

  if (options?.includeExtraEntities === false) {
    return {
      results,
      extraEntities: [],
      referencedEntities: mappedRows.referencedEntities,
      referencedTags: mappedRows.referencedTags,
      referencesByContentEntityId: mappedRows.referencesByContentEntityId,
      chunkMatches,
      exactChunkMatchesByResultId: mappedRows.exactChunkMatchesByResultId,
      resultScores,
      nextLibraryBrowseCursor,
    };
  }

  return {
    results,
    extraEntities: searchExtraEntitiesResult?.extraEntities ?? [],
    referencedEntities: mappedRows.referencedEntities,
    referencedTags: mappedRows.referencedTags,
    referencesByContentEntityId: mappedRows.referencesByContentEntityId,
    chunkMatches,
    exactChunkMatchesByResultId: mappedRows.exactChunkMatchesByResultId,
    resultScores,
    nextLibraryBrowseCursor,
  };
}

/**
 * Unified hybrid search that returns entities with search scores.
 * Use this when you need access to fts_score and vector_score.
 */
export async function hybridSearchWithScores(
  deps: SearchRetrievalDeps,
  params: {
    queryEmbedding?: number[];
    queryText?: string;
    enableExperimentalCoverageRanking?: boolean;
    peopleSearchTerms?: string[];
    queryTextMatchMode?: SearchQueryTextMatchMode;
    strictIntentApplied?: boolean;
    rewriteClassification?: SearchRewriteClassification;
    anchorGroups?: SearchAnchorGroup[];
    phraseGroups?: SearchPhraseGroup[];
    anchorEmbeddings?: SearchAnchorEmbedding[];
    filters?: SearchEntitiesFilters;
    offset?: number;
    limit?: number;
    relevanceThreshold?: number;
    user_id: string;
  },
  options?: {
    user_id?: string;
    projection?: SearchResultProjection;
  },
  read?: StorageReadOptions,
): Promise<HybridSearchResult[]> {
  read?.signal?.throwIfAborted();
  const searchFilters = await resolveCanonicalSearchFilters(
    deps.db,
    {
      userId: params.user_id,
      filters: params.filters,
    },
    read,
  );
  const { data, error } = await executeSearchRetrievalRpc(
    deps,
    "hybrid_search_v2",
    buildSearchRetrievalRpcPayload("hybrid_search_v2", params, searchFilters, {
      omitIncludeNotes: true,
    }),
    read,
  );

  if (error) {
    throw error;
  }

  if (!Array.isArray(data) || data.length === 0) {
    return [];
  }

  const rows = data as HybridSearchRow[];
  const seenScoreResultEntityIds = new Set<string>();

  // Payload is already in ContentEntity shape from SQL
  const results: HybridSearchResult[] = rows
    .map((row): HybridSearchResult | null => {
      const entity = asContentEntity(row.payload);
      if (!entity) {
        return null;
      }

      return {
        entity: projectContentEntity(entity, options?.projection),
        fts_score: row.fts_score ?? 0,
        vector_score: row.vector_score ?? 0,
        matched_source_content_id: row.matched_source_content_id,
        content_entity_id: entity.id,
      };
    })
    .filter((result): result is HybridSearchResult => result != null)
    .filter((result) => {
      if (seenScoreResultEntityIds.has(result.entity.id)) {
        return false;
      }
      seenScoreResultEntityIds.add(result.entity.id);
      return true;
    });
  const taggedEntities = await attachCanonicalTagsToEntities(
    deps.db,
    params.user_id,
    results.map((result) => result.entity),
    read,
  );
  const taggedEntitiesById = new Map(
    taggedEntities.map((entity) => [entity.id, entity]),
  );
  return results.map((result) => ({
    ...result,
    entity: taggedEntitiesById.get(result.entity.id) ?? result.entity,
  }));
}
