import { Effect } from "effect";
import type { NamedEntitySearchEvidence } from "@app/common/features/named-entities/search-evidence";
import type {
  ContentEntity,
  TagEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import type { PreparedSearchRequest } from "@app/common/features/search/logic";
import {
  type SearchPrePaginationCoverageConfig,
  getSearchPrePaginationCoverageConfig,
} from "@app/common/features/search/utils/search-lexical-coverage";
import type {
  SearchIncludeNotesOption,
  SearchResultEntity,
  SearchQualityWarning,
  SearchRetrievalDebug,
} from "@app/common/features/cloud-functions/services/types";
import { addContentEntityUrls } from "~/features/core/utils/page-interactions";
import { getPublicImageUrl } from "~/features/core/utils/image-url";
import { runBoundaryEffect } from "../../core/handlers/handler-effect";
import {
  getSemanticAnchorEligibilityMode,
  SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
} from "./semantic-anchor-planning";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { getEnv } from "../../core/utils/env";
import type { SearchExecutionTimingsCallback } from "./search-server-timing";
import type { SearchRetrievalTiming } from "../logic/search-retrieval-logic";
import { resolveSearchRetrievalBackend } from "./retrieval-backend";
import type {
  RankingMatchedChunk,
  SearchExecutionResult,
} from "./search-execution-types";
import type { SearchRewriteMetadata } from "./search-request-types";
import {
  applySearchMediaIntentFilters,
  normalizeTiktokEntityMedia,
  normalizeTwitterEntityMedia,
  stripTranscriptPayloadsFromResults,
} from "./search-result-entities";
import { getSearchRetrievalConfiguration } from "./search-configuration";
import { buildRankingCoverageEvidenceByResultId } from "./lexical-coverage-boost";
import { getRequestScopedPageInteractionsStorage } from "./search-retrieval-access";
import {
  type PlannedSearchEmbeddingsResult,
  generatePlannedSearchEmbeddings,
} from "./search-embedding-planning";
import {
  type SpeculativeSearchPrefetch,
  findSpeculativePrefetch,
} from "./search-prefetch";
import {
  type SearchRetrievalPassContext,
  executeHybridSearchEffect,
  executeLexicalSearchEffect,
} from "./search-retrieval-passes";
import { escalateSemanticAnchorsEffect } from "./semantic-anchor-escalation";
import {
  buildSearchRetrievalDebug,
  resolveSearchQualityWarning,
} from "./search-retrieval-debug";

const isStatementTimeoutError = (error: unknown): boolean =>
  !!error &&
  typeof error === "object" &&
  ((error as { code?: unknown }).code === "57014" ||
    (typeof (error as { message?: unknown }).message === "string" &&
      (error as { message: string }).message.includes("statement timeout")));

/**
 * Whether a search without extra entities can return its ranking alone,
 * without loading its results.
 */
export const canSearchReturnRankingOnly = (
  prepared: PreparedSearchRequest,
  deps: FunctionHandlerDeps,
): boolean =>
  (prepared.searchParams.filters.namedEntityIds?.length ?? 0) === 0 &&
  prepared.searchParams.filters.mediaIntent == null &&
  getEnv("SEARCH_LIGHTWEIGHT_RANKING_MODE") !== "disabled";

type ExecutePreparedSearchOptions = {
  includeExtraEntities?: boolean;
  includeNotes?: SearchIncludeNotesOption;
  rankingOnly?: boolean;
  rankingCandidateLimit?: number;
  /**
   * The caller checks library membership per visible page, so a
   * saved-library Text ranking may skip it.
   */
  pageMembershipCheck?: boolean;
  onRetrievalTiming?: (timing: SearchRetrievalTiming) => void;
  onExecutionTimings?: SearchExecutionTimingsCallback;
  forceSemanticAnchorsUpfront?: boolean;
  speculativePrefetch?: SpeculativeSearchPrefetch;
};

export type ExecutedPreparedSearchOutput = {
  results: SearchResultEntity[];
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
    namedEntityEvidence?: NamedEntitySearchEvidence[];
  }>;
  rankingMatchedChunksByResultId?: Record<string, RankingMatchedChunk[]>;
  lexicalCoverageEvidenceByResultId?: Record<string, string[]>;
  searchRewriteStatus?: SearchRewriteMetadata["status"];
  searchRewriteWarning?: SearchRewriteMetadata["warning"];
  searchQualityWarning?: SearchQualityWarning;
  retrievalDebug: SearchRetrievalDebug;
  executedSearchParams: PreparedSearchRequest["searchParams"];
  prePaginationCoverageConfig?: SearchPrePaginationCoverageConfig;
  rankingOnlyApplied: boolean;
  pageMembershipCheckApplied: boolean;
};

function executePreparedSearchEffect(
  prepared: PreparedSearchRequest,
  deps: FunctionHandlerDeps,
  options?: ExecutePreparedSearchOptions,
): Effect.Effect<ExecutedPreparedSearchOutput, unknown> {
  return Effect.gen(function* () {
    const executionStartedAt = Date.now();
    const retrievalBackend = resolveSearchRetrievalBackend(
      prepared.userId,
      getSearchRetrievalConfiguration(),
    );
    const mediaIntent = prepared.searchParams.filters.mediaIntent;
    const shouldLoadExtraEntities = options?.includeExtraEntities !== false;
    const pageInteractionsStorage =
      getRequestScopedPageInteractionsStorage(deps);
    const hasNamedEntityFilter =
      (prepared.searchParams.filters.namedEntityIds?.length ?? 0) > 0;
    const shouldUseDirectHybridSearch =
      !hasNamedEntityFilter && !shouldLoadExtraEntities;
    const shouldUseRankingOnlyOutput =
      options?.rankingOnly === true &&
      !shouldLoadExtraEntities &&
      canSearchReturnRankingOnly(prepared, deps);
    const compiledSearchPlan = prepared.searchParams.compiledSearchPlan;
    const speculativePrefetch =
      options?.speculativePrefetch ?? findSpeculativePrefetch(prepared);

    const retrievalContext: SearchRetrievalPassContext = {
      prepared,
      deps,
      pageInteractionsStorage,
      useDirectSearch: shouldUseDirectHybridSearch,
      rankingOnly: shouldUseRankingOnlyOutput,
      preResolvedScope: speculativePrefetch?.scope,
      options,
    };

    const embeddingPreparationStartedAt = Date.now();
    const plannedSearchEmbeddingsResult: PlannedSearchEmbeddingsResult =
      prepared.searchMode !== "lexical" && compiledSearchPlan
        ? yield* Effect.tryPromise({
            try: () =>
              generatePlannedSearchEmbeddings({
                compiledSearchPlan,
                originalQueryText:
                  prepared.searchParams.searchRewrite?.debug?.originalQuery ??
                  prepared.searchParams.queryText,
                strictIntentApplied: prepared.searchParams.strictIntentApplied,
                intentConfidence: prepared.searchParams.intentConfidence,
                phraseGroups: prepared.searchParams.phraseGroups,
                forceSemanticAnchorsUpfront:
                  options?.forceSemanticAnchorsUpfront,
                speculativeQueryEmbedding: speculativePrefetch?.queryEmbedding,
                deps,
              }),
            catch: (error) => error,
          })
        : {
            query: {
              requested: false,
              generated: false,
            },
            anchors: {},
            anchorEligibility: {
              eligible: false,
              reason: "none",
              candidateCount: 0,
              mode: getSemanticAnchorEligibilityMode(),
              version: SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
            },
            qualityDegraded: false,
            strategy: "query_only",
          };
    const plannedSemanticQueryEmbeddingResult =
      plannedSearchEmbeddingsResult.query;
    let plannedSemanticAnchorEmbeddingResult =
      plannedSearchEmbeddingsResult.anchors;
    let embeddingPreparationMs = Date.now() - embeddingPreparationStartedAt;
    const plannedTextSearchParams = compiledSearchPlan
      ? {
          ...prepared.searchParams,
          queryEmbedding: undefined,
          queryText: compiledSearchPlan.lexicalQueryText,
          queryTextMatchMode: compiledSearchPlan.lexicalQueryTextMatchMode,
          anchorEmbeddings: undefined,
        }
      : prepared.searchParams;
    const plannedSemanticQueryEmbedding =
      plannedSemanticQueryEmbeddingResult.embedding;
    const plannedHybridSearchParams =
      compiledSearchPlan && plannedSemanticQueryEmbedding
        ? {
            ...prepared.searchParams,
            queryText: compiledSearchPlan.lexicalQueryText,
            queryTextMatchMode: compiledSearchPlan.lexicalQueryTextMatchMode,
            queryEmbedding: plannedSemanticQueryEmbedding,
            anchorEmbeddings:
              plannedSemanticAnchorEmbeddingResult.anchorEmbeddings,
            semanticAnchorEmbeddingDebug:
              plannedSemanticAnchorEmbeddingResult.debug,
          }
        : undefined;

    let hybridSearchResult: SearchExecutionResult;
    let retrievalMode: SearchRetrievalDebug["retrievalMode"];
    let fallbackReason: SearchRetrievalDebug["fallbackReason"] | undefined;
    let executedSearchParams: PreparedSearchRequest["searchParams"];
    const retrievalStartedAt = Date.now();
    if (prepared.searchMode === "lexical") {
      retrievalMode = "lexical";
      executedSearchParams = plannedTextSearchParams;
      hybridSearchResult = yield* executeLexicalSearchEffect(
        plannedTextSearchParams,
        retrievalContext,
      );
    } else if (compiledSearchPlan && !plannedHybridSearchParams) {
      if (prepared.searchParams.namedEntityRetrieval?.entities.length) {
        return yield* Effect.fail(
          new Error(
            "Named entity search requires the query embedding, which could not be generated",
          ),
        );
      }
      retrievalMode = "lexical";
      fallbackReason = "semantic_embedding_unavailable";
      executedSearchParams = plannedTextSearchParams;
      hybridSearchResult = yield* executeLexicalSearchEffect(
        plannedTextSearchParams,
        retrievalContext,
      );
    } else {
      const hybridSearchParams =
        plannedHybridSearchParams ?? plannedTextSearchParams;
      retrievalMode = "hybrid";
      executedSearchParams = hybridSearchParams;
      hybridSearchResult = yield* executeHybridSearchEffect(
        hybridSearchParams,
        retrievalContext,
      ).pipe(
        Effect.catch((error) => {
          if (
            retrievalBackend === "qdrant" ||
            !hybridSearchParams.queryEmbedding ||
            hybridSearchParams.namedEntityRetrieval?.entities.length ||
            !isStatementTimeoutError(error)
          ) {
            return Effect.fail(error);
          }

          fallbackReason = "statement_timeout";
          deps.services.backendSentry.captureException(error, {
            context: "search:hybrid-statement-timeout-lexical-fallback",
          });
          if (compiledSearchPlan) {
            retrievalMode = "lexical";
            executedSearchParams = plannedTextSearchParams;
            return executeLexicalSearchEffect(
              plannedTextSearchParams,
              retrievalContext,
            );
          }
          const textOnlyHybridSearchParams = {
            ...hybridSearchParams,
            queryEmbedding: undefined,
          };
          retrievalMode = "hybrid";
          executedSearchParams = textOnlyHybridSearchParams;
          return executeHybridSearchEffect(
            textOnlyHybridSearchParams,
            retrievalContext,
          );
        }),
      );
    }
    const firstPassRetrievalMs = Date.now() - retrievalStartedAt;
    const escalation = yield* escalateSemanticAnchorsEffect({
      deferredAnchorInputs: plannedSearchEmbeddingsResult.deferredAnchorInputs,
      retrievalMode,
      firstPassRetrievalMs,
      hybridSearchResult,
      executedSearchParams,
      retrievalContext,
    });
    hybridSearchResult = escalation.hybridSearchResult;
    executedSearchParams = escalation.executedSearchParams;
    plannedSemanticAnchorEmbeddingResult =
      escalation.anchorEmbeddingResult ?? plannedSemanticAnchorEmbeddingResult;
    embeddingPreparationMs += escalation.embeddingMs;
    const retrievalMs = firstPassRetrievalMs + escalation.retrievalMs;
    const { retrievalConfidenceDebug } = escalation;

    options?.onExecutionTimings?.({
      embeddingMs: embeddingPreparationMs,
      retrievalMs,
    });

    const {
      results: initialResults,
      extraEntities,
      chunkMatches,
      rankingMatchedChunksByResultId,
      lexicalCoverageEvidenceByResultId:
        retrievedLexicalCoverageEvidenceByResultId,
      exactChunkMatchesByResultId = {},
    } = hybridSearchResult;
    const lexicalCoverageEvidenceByResultId =
      retrievedLexicalCoverageEvidenceByResultId ??
      buildRankingCoverageEvidenceByResultId(exactChunkMatchesByResultId);
    const prePaginationCoverageConfig =
      shouldUseRankingOnlyOutput ||
      executedSearchParams.enableExperimentalCoverageRanking !== true
        ? undefined
        : getSearchPrePaginationCoverageConfig({
            query: executedSearchParams.queryText,
            matchMode: executedSearchParams.queryTextMatchMode ?? "OR",
            sortBy: executedSearchParams.filters.sortBy,
            anchorGroups: executedSearchParams.anchorGroups,
            peopleSearchTerms: executedSearchParams.peopleSearchTerms,
            rewriteClassification:
              executedSearchParams.searchRewrite?.debug?.decision
                ?.classification,
          });

    const retrievalDebug = buildSearchRetrievalDebug({
      prepared,
      executedSearchParams,
      retrievalBackend,
      retrievalMode,
      usedDirectRpc: shouldUseDirectHybridSearch,
      fallbackReason,
      plannedEmbeddings: plannedSearchEmbeddingsResult,
      anchorEmbeddingDebug: plannedSemanticAnchorEmbeddingResult.debug,
      retrievalConfidenceDebug,
      embeddingPreparationMs,
      retrievalMs,
      resultScores: hybridSearchResult.resultScores ?? [],
    });

    const resultHydrationStartedAt = Date.now();
    const filteredResults = applySearchMediaIntentFilters(
      initialResults,
      mediaIntent,
    );

    const resolvedExtraEntities =
      mediaIntent && shouldLoadExtraEntities
        ? (yield* Effect.tryPromise({
            try: () =>
              pageInteractionsStorage.loadSearchExtraEntities(
                {
                  results: filteredResults,
                  user_id: prepared.userId,
                },
                {
                  projection: prepared.projection,
                },
              ),
            catch: (error) => error,
          })).extraEntities
        : extraEntities;

    const referencedEntities = hybridSearchResult.referencedEntities.filter(
      (entity) =>
        filteredResults.some((result) => result.id === entity.id) === false,
    );
    const entitiesWithUrls = addContentEntityUrls(
      [...filteredResults, ...resolvedExtraEntities, ...referencedEntities].map(
        (entity) =>
          normalizeTiktokEntityMedia(normalizeTwitterEntityMedia(entity)),
      ),
      deps.services.runtimeConfig,
      {
        userId: prepared.userId,
        getPublicImageUrl,
      },
    );

    const shouldIncludeTranscriptPayload =
      typeof prepared.searchParams.queryText === "string" &&
      prepared.searchParams.queryText.trim().length > 0;

    const hydratedResultsBase = shouldIncludeTranscriptPayload
      ? entitiesWithUrls.slice(0, filteredResults.length)
      : stripTranscriptPayloadsFromResults(
          entitiesWithUrls.slice(0, filteredResults.length),
        );
    const hydratedResults = hydratedResultsBase.map(
      (result): SearchResultEntity => {
        const existingSearchResult = result as SearchResultEntity;

        return {
          ...result,
          searchChunkMatches:
            exactChunkMatchesByResultId[result.id] ??
            existingSearchResult.searchChunkMatches,
        };
      },
    );

    const supportsEmbeddings =
      prepared.searchMode !== "lexical"
        ? yield* deps.services.openRouter.supportsEmbeddingsEffect
            ? deps.services.openRouter.supportsEmbeddingsEffect()
            : Effect.tryPromise({
                try: () => deps.services.openRouter.supportsEmbeddings(),
                catch: (error) => error,
              })
        : true;
    const searchQualityWarning = resolveSearchQualityWarning({
      prepared,
      supportsEmbeddings,
      plannedEmbeddings: plannedSearchEmbeddingsResult,
      escalationQualityDegraded: escalation.qualityDegraded,
      fallbackReason,
    });

    if (retrievalDebug.timings) {
      retrievalDebug.timings.resultHydrationMs =
        Date.now() - resultHydrationStartedAt;
      retrievalDebug.timings.executionMs = Date.now() - executionStartedAt;
    }

    return {
      results: hydratedResults,
      extraEntities: entitiesWithUrls.slice(
        filteredResults.length,
        filteredResults.length + resolvedExtraEntities.length,
      ),
      referencedEntities: entitiesWithUrls.slice(
        filteredResults.length + resolvedExtraEntities.length,
      ),
      referencedTags: hybridSearchResult.referencedTags,
      referencesByContentEntityId:
        hybridSearchResult.referencesByContentEntityId,
      chunkMatches,
      rankingMatchedChunksByResultId,
      lexicalCoverageEvidenceByResultId,
      searchRewriteStatus: prepared.searchParams.searchRewrite?.status,
      searchRewriteWarning: prepared.searchParams.searchRewrite?.warning,
      searchQualityWarning,
      retrievalDebug,
      executedSearchParams,
      prePaginationCoverageConfig,
      rankingOnlyApplied: shouldUseRankingOnlyOutput,
      pageMembershipCheckApplied:
        hybridSearchResult.pageMembershipCheckApplied === true,
    };
  });
}

export function executePreparedSearch(
  prepared: PreparedSearchRequest,
  deps: FunctionHandlerDeps,
  options?: ExecutePreparedSearchOptions,
): Promise<ExecutedPreparedSearchOutput> {
  return runBoundaryEffect(
    executePreparedSearchEffect(prepared, deps, options),
    { signal: deps.request?.signal },
  );
}
