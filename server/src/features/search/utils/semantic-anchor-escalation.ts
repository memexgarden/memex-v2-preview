import { Effect } from "effect";
import type { PreparedSearchRequest } from "@app/common/features/search/logic";
import type { SearchRetrievalDebug } from "@app/common/features/cloud-functions/services/types";
import {
  type SemanticAnchorRetrievalConfidenceDebug,
  resolveSemanticAnchorRetrievalConfidence,
  SEMANTIC_ANCHOR_RETRIEVAL_CONFIDENCE_VERSION,
  SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE,
} from "./semantic-anchor-planning";
import type { SearchExecutionResult } from "./search-execution-types";
import { shouldIncludeSearchTimingDebug } from "./search-configuration";
import {
  type PlannedSearchEmbeddingsResult,
  generateDeferredSemanticAnchorEmbeddings,
  type PlannedSemanticAnchorEmbeddingResult,
} from "./search-embedding-planning";
import {
  type SearchRetrievalPassContext,
  executeHybridSearchEffect,
} from "./search-retrieval-passes";

/**
 * Adds the deferred anchors with a second hybrid retrieval when the results of
 * the first one are weak. Keeps the first results when that is not possible.
 */
export const escalateSemanticAnchorsEffect = (input: {
  deferredAnchorInputs: PlannedSearchEmbeddingsResult["deferredAnchorInputs"];
  retrievalMode: SearchRetrievalDebug["retrievalMode"];
  firstPassRetrievalMs: number;
  hybridSearchResult: SearchExecutionResult;
  executedSearchParams: PreparedSearchRequest["searchParams"];
  retrievalContext: SearchRetrievalPassContext;
}) =>
  Effect.gen(function* () {
    const {
      deferredAnchorInputs,
      retrievalMode,
      firstPassRetrievalMs,
      retrievalContext,
    } = input;
    const { deps } = retrievalContext;
    let { hybridSearchResult, executedSearchParams } = input;
    let retrievalConfidenceDebug:
      SemanticAnchorRetrievalConfidenceDebug | undefined;
    let escalationQualityDegraded = false;
    let anchorEmbeddingResult: PlannedSemanticAnchorEmbeddingResult | undefined;
    let embeddingMs = 0;
    let retrievalMs = 0;

    if (
      deferredAnchorInputs &&
      deferredAnchorInputs.length > 0 &&
      retrievalMode === "hybrid"
    ) {
      const confidenceDecision = resolveSemanticAnchorRetrievalConfidence({
        resultCount: hybridSearchResult.results.length,
        resultScores: hybridSearchResult.resultScores ?? [],
      });
      const firstPass = {
        ...confidenceDecision.firstPass,
        ...(shouldIncludeSearchTimingDebug()
          ? { durationMs: firstPassRetrievalMs }
          : {}),
      };
      retrievalConfidenceDebug = {
        version: SEMANTIC_ANCHOR_RETRIEVAL_CONFIDENCE_VERSION,
        maximumWeakTopWeightedAnchorEvidence:
          SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE,
        decisionReason: confidenceDecision.decisionReason,
        outcome: "not_escalated",
        firstPass,
      };

      if (confidenceDecision.shouldEscalate) {
        const escalatedAnchors = yield* Effect.tryPromise({
          try: () =>
            generateDeferredSemanticAnchorEmbeddings({
              inputs: deferredAnchorInputs,
              deps,
            }),
          catch: (error) => error,
        });
        anchorEmbeddingResult = escalatedAnchors.result;
        const escalationEmbeddingMs = escalatedAnchors.result.debug?.durationMs;
        embeddingMs += escalationEmbeddingMs ?? 0;
        escalationQualityDegraded = escalatedAnchors.qualityDegraded;
        retrievalConfidenceDebug.outcome = escalatedAnchors.qualityDegraded
          ? "anchor_generation_failed"
          : "escalated";
        retrievalConfidenceDebug.escalation =
          shouldIncludeSearchTimingDebug() && escalationEmbeddingMs != null
            ? { embeddingDurationMs: escalationEmbeddingMs }
            : {};

        if (
          escalatedAnchors.result.anchorEmbeddings &&
          escalatedAnchors.result.anchorEmbeddings.length > 0
        ) {
          const escalatedSearchParams = {
            ...executedSearchParams,
            anchorEmbeddings: escalatedAnchors.result.anchorEmbeddings,
            semanticAnchorEmbeddingDebug: escalatedAnchors.result.debug,
          };
          const escalationRetrievalStartedAt = Date.now();
          const escalatedSearchResult = yield* executeHybridSearchEffect(
            escalatedSearchParams,
            retrievalContext,
          ).pipe(
            Effect.catch((error) => {
              escalationQualityDegraded = true;
              if (retrievalConfidenceDebug) {
                retrievalConfidenceDebug.outcome = "anchor_retrieval_failed";
              }
              deps.services.logger.warn(
                "Failed escalated semantic anchor retrieval; preserving query-only results",
                { error },
              );
              deps.services.backendSentry.captureException(error, {
                context:
                  "search:semantic-anchor-retrieval-confidence-search-fallback",
              });
              return Effect.succeed(null);
            }),
          );
          if (escalatedSearchResult) {
            hybridSearchResult = escalatedSearchResult;
            executedSearchParams = escalatedSearchParams;
          }
          const escalationRetrievalMs =
            Date.now() - escalationRetrievalStartedAt;
          retrievalMs += escalationRetrievalMs;
          if (shouldIncludeSearchTimingDebug()) {
            retrievalConfidenceDebug.escalation.retrievalDurationMs =
              escalationRetrievalMs;
          }
        }
      }
    }

    return {
      hybridSearchResult,
      executedSearchParams,
      /** Set when the deferred anchor embeddings were requested. */
      anchorEmbeddingResult,
      embeddingMs,
      retrievalMs,
      retrievalConfidenceDebug,
      qualityDegraded: escalationQualityDegraded,
    };
  });
