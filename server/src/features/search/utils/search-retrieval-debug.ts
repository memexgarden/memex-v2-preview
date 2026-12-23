import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type {
  SearchQualityWarning,
  SearchRetrievalDebug,
} from "@app/common/features/cloud-functions/services/types";
import type { SemanticAnchorRetrievalConfidenceDebug } from "./semantic-anchor-planning";
import { shouldIncludeSearchTimingDebug } from "./search-configuration";
import type {
  PlannedSearchEmbeddingsResult,
  PlannedSemanticAnchorEmbeddingResult,
} from "./search-embedding-planning";

/** Describes how a prepared search was executed. */
export function buildSearchRetrievalDebug({
  prepared,
  executedSearchParams,
  retrievalBackend,
  retrievalMode,
  usedDirectRpc,
  fallbackReason,
  plannedEmbeddings,
  anchorEmbeddingDebug,
  retrievalConfidenceDebug,
  embeddingPreparationMs,
  retrievalMs,
  resultScores,
}: {
  prepared: PreparedSearchRequest;
  executedSearchParams: PreparedSearchRequest["searchParams"];
  retrievalBackend: SearchRetrievalDebug["backend"];
  retrievalMode: SearchRetrievalDebug["retrievalMode"];
  usedDirectRpc: boolean;
  fallbackReason: SearchRetrievalDebug["fallbackReason"];
  plannedEmbeddings: PlannedSearchEmbeddingsResult;
  anchorEmbeddingDebug: PlannedSemanticAnchorEmbeddingResult["debug"];
  retrievalConfidenceDebug: SemanticAnchorRetrievalConfidenceDebug | undefined;
  embeddingPreparationMs: number;
  retrievalMs: number;
  resultScores: SearchRetrievalDebug["resultScores"];
}): SearchRetrievalDebug {
  const compiledSearchPlan = prepared.searchParams.compiledSearchPlan;
  const includeTimingDebug = shouldIncludeSearchTimingDebug();
  const semanticAnchorEmbeddingDebug =
    executedSearchParams.semanticAnchorEmbeddingDebug ?? anchorEmbeddingDebug;
  const embeddingStrategy =
    retrievalConfidenceDebug?.outcome === "escalated"
      ? ("retrieval_first_escalation" as const)
      : plannedEmbeddings.strategy;
  return {
    backend: retrievalBackend,
    namedEntityResolution: prepared.searchParams.namedEntityResolution,
    plannedSearch: compiledSearchPlan != null,
    retrievalMode,
    usedDirectRpc,
    fallbackReason,
    compiledSearchPlan,
    semanticEmbedding: {
      requested: plannedEmbeddings.query.requested,
      generated: plannedEmbeddings.query.generated,
      ...(includeTimingDebug
        ? {
            durationMs: plannedEmbeddings.query.durationMs,
          }
        : {}),
      failureReason: plannedEmbeddings.query.failureReason,
    },
    semanticAnchorEligibility: plannedEmbeddings.anchorEligibility,
    ...(retrievalConfidenceDebug
      ? {
          semanticAnchorRetrievalConfidence: retrievalConfidenceDebug,
        }
      : {}),
    ...(semanticAnchorEmbeddingDebug
      ? {
          semanticAnchorEmbeddings: {
            requested: semanticAnchorEmbeddingDebug.requested,
            generated: semanticAnchorEmbeddingDebug.generated,
            count: semanticAnchorEmbeddingDebug.count,
            texts: semanticAnchorEmbeddingDebug.texts,
            ...(includeTimingDebug
              ? {
                  durationMs: semanticAnchorEmbeddingDebug.durationMs,
                }
              : {}),
            failureReason: semanticAnchorEmbeddingDebug.failureReason,
          },
        }
      : {}),
    searchRewrite: prepared.searchParams.searchRewrite?.debug,
    ...(includeTimingDebug
      ? {
          timings: {
            ...prepared.preparationTimings,
            embeddingStrategy,
            embeddingPreparationMs,
            retrievalMs,
          },
        }
      : {}),
    executedQuery: {
      text: executedSearchParams.queryText,
      matchMode: executedSearchParams.queryTextMatchMode ?? "OR",
      hasQueryEmbedding: executedSearchParams.queryEmbedding != null,
      strictIntentApplied: executedSearchParams.strictIntentApplied === true,
    },
    resultScores,
  };
}

/** The warning that tells the user why a search has a lower quality. */
export function resolveSearchQualityWarning({
  prepared,
  supportsEmbeddings,
  plannedEmbeddings,
  escalationQualityDegraded,
  fallbackReason,
}: {
  prepared: PreparedSearchRequest;
  supportsEmbeddings: boolean;
  plannedEmbeddings: PlannedSearchEmbeddingsResult;
  escalationQualityDegraded: boolean;
  fallbackReason: SearchRetrievalDebug["fallbackReason"];
}): SearchQualityWarning | undefined {
  const embeddingFailure = plannedEmbeddings.query.failureReason;
  return (prepared.searchMode !== "lexical" && !supportsEmbeddings) ||
    embeddingFailure === "missing_openrouter_config"
    ? "openrouter_key_missing"
    : embeddingFailure === "memex_credits_exhausted"
      ? "memex_credits_exhausted"
      : prepared.searchParams.searchRewrite?.warning ===
            "search_rewrite_failed" ||
          plannedEmbeddings.qualityDegraded ||
          escalationQualityDegraded ||
          fallbackReason === "statement_timeout"
        ? "search_quality_degraded"
        : undefined;
}
