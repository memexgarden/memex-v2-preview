import { Effect } from "effect";
import { mapHybridSearchRowsToContentEntities } from "@app/common/features/core/utils/search/hybrid-search-row-mapping";
import type { HybridSearchRow } from "@app/common/features/page-interactions/utils/types";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import { buildSearchQueryText } from "@app/common/features/core/utils/search/search-query-text";
import { getSearchPrePaginationCoverageConfig } from "@app/common/features/core/utils/search/search-lexical-coverage";
import { buildLexicalCandidateConceptGroups } from "@app/common/features/search/utils/strict-search-query";
import { resolveHybridSearchRankingConfig } from "@app/common/features/core/utils/search/search-ranking-config";
import type { SearchIncludeNotesOption } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { readEffect } from "../../core/utils/read-effect";
import {
  canUseDirectQdrantUserScope,
  canRankWithPageMembershipCheck,
} from "./qdrant-scope";
import { serializeSearchPhraseGroups } from "./search-workflow-helpers";
import { normalizeIncludeNotesForRpc } from "./search-include-notes";
import { applySearchRankingExperimentConfig } from "./search-configuration";
import { buildSearchMatchPlan } from "./search-match-plan";
import {
  getDirectRpcAuthContext,
  executeSearchRetrievalRpc,
  getSearchRouting,
} from "./search-retrieval-access";
import {
  serializeSearchAnchorGroups,
  withStrictIntentRankingConfig,
  buildSearchFilterRpcParams,
  serializeSearchAnchorEmbeddings,
  toPgVector,
} from "./search-rpc-params";
import {
  mapRankingOnlySearchRows,
  collectRpcResultScores,
} from "./search-rpc-rows";
import type {
  SearchRetrievalTiming,
  PreResolvedQdrantSearchScope,
} from "../logic/types";
import type { SearchExecutionResult } from "./types";

function buildKeywordQueryText({
  queryText,
  queryTextMatchMode = "OR",
  strictIntentApplied,
}: PreparedSearchRequest["searchParams"]): string | undefined {
  if (typeof queryText !== "string") return undefined;
  const lookupText =
    queryTextMatchMode === "OR" && !strictIntentApplied
      ? buildSearchMatchPlan(queryText)?.lookupText
      : undefined;
  return buildSearchQueryText(lookupText ?? queryText, queryTextMatchMode);
}

export const executeLexicalSearchRpcDirect = Effect.fnUntraced(function* (
  prepared: PreparedSearchRequest,
  deps: FunctionHandlerDeps,
  options?: {
    includeNotes?: SearchIncludeNotesOption;
    rankingOnly?: boolean;
    rankingCandidateLimit?: number;
    onRetrievalTiming?: (timing: SearchRetrievalTiming) => void;
    preResolvedScope?: PreResolvedQdrantSearchScope;
    pageMembershipCheck?: boolean;
  },
): Effect.fn.Return<Omit<SearchExecutionResult, "extraEntities">, unknown> {
  const authContext = yield* Effect.try({
    try: () => getDirectRpcAuthContext(deps),
    catch: (error) => error,
  });

  const {
    queryText,
    peopleSearchTerms,
    queryTextMatchMode = "OR",
    filters,
    anchorGroups,
    phraseGroups,
  } = prepared.searchParams;
  const searchQueryText = buildKeywordQueryText(prepared.searchParams);
  const rankingConfig = applySearchRankingExperimentConfig(
    resolveHybridSearchRankingConfig({
      queryText,
      queryTextMatchMode,
      strictIntentApplied: prepared.searchParams.strictIntentApplied,
      hasQueryEmbedding: false,
      contentTypes: filters.contentTypes,
      mediaIntent: filters.mediaIntent,
    }),
  );
  const shouldIncludeStrictIntentEvidence =
    prepared.searchParams.strictIntentApplied === true;
  const serializedAnchorGroups = shouldIncludeStrictIntentEvidence
    ? serializeSearchAnchorGroups(anchorGroups)
    : undefined;
  const serializedPhraseGroups = shouldIncludeStrictIntentEvidence
    ? serializeSearchPhraseGroups(phraseGroups)
    : undefined;
  const rpcRankingConfig = withStrictIntentRankingConfig({
    rankingConfig,
    strictIntentApplied: prepared.searchParams.strictIntentApplied,
    anchorGroups,
    phraseGroups,
  });
  const prePaginationCoverageConfig =
    options?.rankingOnly ||
    prepared.searchParams.enableExperimentalCoverageRanking !== true
      ? undefined
      : getSearchPrePaginationCoverageConfig({
          query: queryText,
          matchMode: queryTextMatchMode,
          sortBy: filters.sortBy,
          anchorGroups,
          peopleSearchTerms,
          rewriteClassification:
            prepared.searchParams.searchRewrite?.debug?.decision
              ?.classification,
        });
  const outputRankingConfig = options?.rankingOnly
    ? {
        ...rpcRankingConfig,
        internalOutputMode: "ranking",
        ...(queryTextMatchMode === "OR"
          ? { internalMatchQuery: queryText }
          : {}),
        ...(options.rankingCandidateLimit != null
          ? { internalCandidateLimit: options.rankingCandidateLimit }
          : {}),
      }
    : {
        ...rpcRankingConfig,
        ...(prePaginationCoverageConfig ?? {}),
      };

  const payload: Record<string, unknown> = {
    p_user_id: prepared.userId,
    p_query_text:
      typeof searchQueryText === "string" && searchQueryText.length > 0
        ? searchQueryText
        : undefined,
    p_query_text_match_mode: queryTextMatchMode,
    p_people_search_terms: peopleSearchTerms,
    p_anchor_groups: serializedAnchorGroups,
    p_phrase_groups: serializedPhraseGroups,
    ...buildSearchFilterRpcParams(filters),
    p_offset: prepared.offset,
    p_limit: prepared.limit,
    p_relevance_threshold: prepared.searchParams.relevanceThreshold,
    p_ranking_config: {
      ...outputRankingConfig,
      mediaIntent: filters.mediaIntent,
      siteDomains: filters.siteDomains,
    },
    p_include_notes: normalizeIncludeNotesForRpc(options?.includeNotes),
  };
  const pageMembershipCheckApplied =
    options?.rankingOnly === true &&
    options.pageMembershipCheck === true &&
    canUseDirectQdrantUserScope(payload, {
      enabled: deps.searchWorkflow.directQdrantUserScopeEnabled,
    }) &&
    canRankWithPageMembershipCheck(payload);
  if (pageMembershipCheckApplied) {
    payload.p_ranking_config = {
      ...(payload.p_ranking_config as Record<string, unknown>),
      internalPageMembershipCheck: true,
    };
  }
  const responseBody = yield* readEffect(() =>
    executeSearchRetrievalRpc(
      deps,
      {
        apiUrl: getSearchRouting(deps).restUrl,
        rpcName: "lexical_search_v2",
        apiKey: authContext.apiKey,
        authorizationHeader: authContext.authorizationHeader,
        payload,
      },
      options?.onRetrievalTiming,
      options?.preResolvedScope,
    ),
  );

  if (!Array.isArray(responseBody)) {
    return yield* Effect.fail(
      new Error("lexical_search_v2 RPC returned an invalid response shape"),
    );
  }

  if (options?.rankingOnly) {
    return {
      ...mapRankingOnlySearchRows(responseBody as HybridSearchRow[]),
      pageMembershipCheckApplied,
    };
  }

  return {
    ...mapHybridSearchRowsToContentEntities(
      responseBody as HybridSearchRow[],
      prepared.projection,
    ),
    resultScores: collectRpcResultScores(responseBody as HybridSearchRow[]),
  };
});

export const executeHybridSearchRpcDirect = Effect.fnUntraced(function* (
  prepared: PreparedSearchRequest,
  deps: FunctionHandlerDeps,
  options?: {
    includeNotes?: SearchIncludeNotesOption;
    rankingOnly?: boolean;
    rankingCandidateLimit?: number;
    onRetrievalTiming?: (timing: SearchRetrievalTiming) => void;
    noQuery?: boolean;
    preResolvedScope?: PreResolvedQdrantSearchScope;
  },
): Effect.fn.Return<Omit<SearchExecutionResult, "extraEntities">, unknown> {
  const authContext = yield* Effect.try({
    try: () => getDirectRpcAuthContext(deps),
    catch: (error) => error,
  });

  const {
    queryEmbedding,
    queryText,
    peopleSearchTerms,
    queryTextMatchMode = "OR",
    filters,
    anchorGroups,
    phraseGroups,
    anchorEmbeddings,
  } = prepared.searchParams;
  const searchQueryText = buildKeywordQueryText(prepared.searchParams);
  const rankingConfig = applySearchRankingExperimentConfig(
    resolveHybridSearchRankingConfig({
      queryText,
      queryTextMatchMode,
      strictIntentApplied: prepared.searchParams.strictIntentApplied,
      hasQueryEmbedding: queryEmbedding != null,
      contentTypes: filters.contentTypes,
      mediaIntent: filters.mediaIntent,
    }),
  );
  const shouldIncludeStrictIntentEvidence =
    prepared.searchParams.strictIntentApplied === true;
  const serializedAnchorGroups = shouldIncludeStrictIntentEvidence
    ? serializeSearchAnchorGroups(anchorGroups)
    : undefined;
  const serializedPhraseGroups = shouldIncludeStrictIntentEvidence
    ? serializeSearchPhraseGroups(phraseGroups)
    : undefined;
  const serializedAnchorEmbeddings = shouldIncludeStrictIntentEvidence
    ? serializeSearchAnchorEmbeddings(anchorEmbeddings)
    : undefined;
  const rpcRankingConfig = withStrictIntentRankingConfig({
    rankingConfig,
    strictIntentApplied: prepared.searchParams.strictIntentApplied,
    anchorGroups,
    phraseGroups,
    anchorEmbeddings,
  });
  const prePaginationCoverageConfig =
    options?.rankingOnly ||
    prepared.searchParams.enableExperimentalCoverageRanking !== true
      ? undefined
      : getSearchPrePaginationCoverageConfig({
          query: queryText,
          matchMode: queryTextMatchMode,
          sortBy: filters.sortBy,
          anchorGroups,
          peopleSearchTerms,
          rewriteClassification:
            prepared.searchParams.searchRewrite?.debug?.decision
              ?.classification,
        });
  const outputRankingConfig = options?.rankingOnly
    ? {
        ...rpcRankingConfig,
        internalOutputMode: "ranking",
        ...(queryTextMatchMode === "OR"
          ? { internalMatchQuery: queryText }
          : {}),
        ...(options.rankingCandidateLimit != null
          ? { internalCandidateLimit: options.rankingCandidateLimit }
          : {}),
      }
    : {
        ...rpcRankingConfig,
        ...(prePaginationCoverageConfig ?? {}),
      };

  const rewriteIntent =
    prepared.searchParams.searchRewrite?.debug?.heuristicRewriteResult;
  const lexicalCandidateConceptGroups =
    !options?.noQuery &&
    prepared.searchParams.strictIntentApplied === true &&
    rewriteIntent
      ? buildLexicalCandidateConceptGroups(rewriteIntent)
      : undefined;
  const hybridRankingConfig = {
    ...outputRankingConfig,
    mediaIntent: filters.mediaIntent,
    siteDomains: filters.siteDomains,
    ...(lexicalCandidateConceptGroups ? { lexicalCandidateConceptGroups } : {}),
  };
  const responseBody = yield* readEffect(() =>
    executeSearchRetrievalRpc(
      deps,
      {
        apiUrl: getSearchRouting(deps).restUrl,
        apiKey: authContext.apiKey,
        authorizationHeader: authContext.authorizationHeader,
        rpcName: "hybrid_search_v2",
        payload: {
          p_user_id: prepared.userId,
          p_query_embedding: options?.noQuery
            ? undefined
            : queryEmbedding
              ? toPgVector(queryEmbedding)
              : undefined,
          p_query_text: options?.noQuery
            ? undefined
            : typeof searchQueryText === "string" && searchQueryText.length > 0
              ? searchQueryText
              : undefined,
          p_query_text_match_mode: options?.noQuery
            ? undefined
            : queryTextMatchMode,
          p_people_search_terms: options?.noQuery
            ? undefined
            : peopleSearchTerms,
          p_anchor_groups: options?.noQuery
            ? undefined
            : serializedAnchorGroups,
          p_phrase_groups: options?.noQuery
            ? undefined
            : serializedPhraseGroups,
          p_anchor_embeddings: options?.noQuery
            ? undefined
            : serializedAnchorEmbeddings,
          ...buildSearchFilterRpcParams(filters),
          p_offset: prepared.offset,
          p_limit: prepared.limit,
          p_relevance_threshold: options?.noQuery
            ? undefined
            : prepared.searchParams.relevanceThreshold,
          p_ranking_config: options?.noQuery
            ? filters.siteDomains?.length
              ? { siteDomains: filters.siteDomains }
              : undefined
            : {
                ...hybridRankingConfig,
                ...(queryEmbedding &&
                prepared.searchParams.namedEntityRetrieval?.entities.length
                  ? {
                      namedEntityRetrieval:
                        prepared.searchParams.namedEntityRetrieval,
                    }
                  : {}),
              },
          p_include_notes: normalizeIncludeNotesForRpc(options?.includeNotes),
        },
      },
      options?.onRetrievalTiming,
      options?.noQuery ? undefined : options?.preResolvedScope,
    ),
  );

  if (!Array.isArray(responseBody)) {
    return yield* Effect.fail(
      new Error("hybrid_search_v2 RPC returned an invalid response shape"),
    );
  }

  if (options?.rankingOnly) {
    return mapRankingOnlySearchRows(responseBody as HybridSearchRow[]);
  }

  return {
    ...mapHybridSearchRowsToContentEntities(
      responseBody as HybridSearchRow[],
      prepared.projection,
    ),
    resultScores: collectRpcResultScores(responseBody as HybridSearchRow[]),
  };
});
