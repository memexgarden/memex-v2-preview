import { Effect } from "effect";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type {
  SearchIncludeNotesOption,
  SearchRetrievalDebug,
  SearchResultEntity,
} from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  resolveSearchRewriteRetrievalConfidence,
  SEARCH_REWRITE_RETRIEVAL_CONFIDENCE_VERSION,
  SEARCH_REWRITE_MIN_STRONG_TERM_COVERAGE,
  SEARCH_REWRITE_MIN_STRONG_NORMALIZED_FTS_SCORE,
  SEARCH_REWRITE_MIN_STRONG_NORMALIZED_VECTOR_SCORE,
  SEARCH_REWRITE_MIN_CROSS_CHANNEL_FTS_SCORE,
  SEARCH_REWRITE_MIN_CROSS_CHANNEL_VECTOR_SCORE,
} from "./search-rewrite-retrieval-confidence";
import type {
  SearchExecutionTimingsCallback,
  SearchPreparationTimingsCallback,
} from "./search-server-timing";
import type { SpeculativeSearchPrefetchSlot } from "./search-prefetch";
import { prepareSearchRequestEffect } from "./prepare-search-request";
import {
  executePreparedSearchEffect,
  type ExecutedPreparedSearchOutput,
} from "./execute-prepared-search";
import type { SearchRetrievalTiming, SearchContentInput } from "../logic/types";

type PreparedSearchExecutionOptions = {
  includeExtraEntities?: boolean;
  includeNotes?: SearchIncludeNotesOption;
  rankingOnly?: boolean;
  /**
   * Ranks from one candidate pool of this size per channel, instead of a
   * pool sized by the result limit that widens until the limit is met.
   */
  rankingCandidateLimit?: number;
  onRetrievalTiming?: (timing: SearchRetrievalTiming) => void;
  onExecutionTimings?: SearchExecutionTimingsCallback;
};

export const prepareAndExecuteSearchWithRewriteGate = Effect.fnUntraced(
  function* (params: {
    input: SearchContentInput;
    deps: FunctionHandlerDeps;
    namedEntityIndexingEnabled?: boolean;
    executionOptions?: PreparedSearchExecutionOptions;
    onPreparationTimings?: SearchPreparationTimingsCallback;
    /**
     * Can replace the search and its options once its preparation is final,
     * that is when no rewrite can follow the search.
     */
    resolveFinalSearch?: (prepared: PreparedSearchRequest) => Effect.Effect<
      | {
          prepared: PreparedSearchRequest;
          executionOptions: PreparedSearchExecutionOptions;
        }
      | undefined,
      unknown
    >;
  }): Effect.fn.Return<
    {
      prepared: PreparedSearchRequest;
      executedSearch: ExecutedPreparedSearchOutput;
    },
    unknown
  > {
    const firstPassStartedAt = Date.now();
    const firstPassPrefetchSlot: SpeculativeSearchPrefetchSlot = {};
    let prepared = yield* prepareSearchRequestEffect(
      params.input,
      params.deps,
      {
        deferUncertainRewrite: true,
        namedEntityIndexingEnabled: params.namedEntityIndexingEnabled,
        speculativePrefetchSlot: firstPassPrefetchSlot,
        onPreparationTimings: params.onPreparationTimings,
      },
    );
    const rewriteDecision =
      prepared.searchParams.searchRewrite?.debug?.decision;
    const finalSearch =
      rewriteDecision?.retrievalFirst !== true && params.resolveFinalSearch
        ? yield* params.resolveFinalSearch(prepared)
        : undefined;
    if (finalSearch) {
      prepared = finalSearch.prepared;
    }
    const firstPassExecutionOptions =
      finalSearch?.executionOptions ?? params.executionOptions;
    let executedSearch = yield* executePreparedSearchEffect(
      prepared,
      params.deps,
      {
        ...firstPassExecutionOptions,
        speculativePrefetch: firstPassPrefetchSlot.prefetch,
      },
    );
    if (rewriteDecision?.retrievalFirst !== true) {
      return { prepared, executedSearch };
    }
    const firstPassMs = Date.now() - firstPassStartedAt;
    if (executedSearch.retrievalDebug.timings) {
      executedSearch.retrievalDebug.timings.rewriteGateFirstPassMs =
        firstPassMs;
    }

    const confidenceDecision = resolveSearchRewriteRetrievalConfidence({
      query:
        prepared.searchParams.searchRewrite?.debug?.originalQuery ??
        params.input.query ??
        "",
      resultCount: executedSearch.results.length,
      resultScores: executedSearch.retrievalDebug.resultScores,
      allowCrossChannelAgreement: rewriteDecision.reason === "unknown",
      topRankingCoveredTerms: (() => {
        const coveredTerms = (
          executedSearch.results[0] as unknown as Record<string, unknown>
        )?.rankingCoveredTerms;
        return Array.isArray(coveredTerms)
          ? coveredTerms.filter(
              (term): term is string => typeof term === "string",
            )
          : undefined;
      })(),
    });
    const retrievalConfidenceDebug: NonNullable<
      SearchRetrievalDebug["uncertainRewriteRetrievalConfidence"]
    > = {
      version: SEARCH_REWRITE_RETRIEVAL_CONFIDENCE_VERSION,
      minimumStrongTermCoverage: SEARCH_REWRITE_MIN_STRONG_TERM_COVERAGE,
      minimumStrongNormalizedFtsScore:
        SEARCH_REWRITE_MIN_STRONG_NORMALIZED_FTS_SCORE,
      minimumStrongNormalizedVectorScore:
        SEARCH_REWRITE_MIN_STRONG_NORMALIZED_VECTOR_SCORE,
      minimumCrossChannelFtsScore: SEARCH_REWRITE_MIN_CROSS_CHANNEL_FTS_SCORE,
      minimumCrossChannelVectorScore:
        SEARCH_REWRITE_MIN_CROSS_CHANNEL_VECTOR_SCORE,
      decisionReason: confidenceDecision.decisionReason,
      outcome: confidenceDecision.shouldRewrite ? "escalated" : "not_escalated",
      firstPass: confidenceDecision.firstPass,
    };
    executedSearch.retrievalDebug.uncertainRewriteRetrievalConfidence =
      retrievalConfidenceDebug;

    if (!confidenceDecision.shouldRewrite) {
      return { prepared, executedSearch };
    }

    const escalationPreparationStartedAt = Date.now();
    const escalationPrefetchSlot: SpeculativeSearchPrefetchSlot = {};
    const rewrittenPrepared = yield* prepareSearchRequestEffect(
      params.input,
      params.deps,
      {
        namedEntityIndexingEnabled: params.namedEntityIndexingEnabled,
        speculativePrefetchSlot: escalationPrefetchSlot,
        existingQueryEmbedding: firstPassPrefetchSlot.prefetch?.queryEmbedding,
        existingScope: firstPassPrefetchSlot.prefetch?.scope,
        onPreparationTimings: params.onPreparationTimings,
      },
    );
    const escalationPreparationMs = Date.now() - escalationPreparationStartedAt;
    if (
      rewrittenPrepared.searchParams.compiledSearchPlan?.plannerApplied !== true
    ) {
      retrievalConfidenceDebug.outcome = "rewrite_failed";
      prepared.searchParams.searchRewrite =
        rewrittenPrepared.searchParams.searchRewrite;
      executedSearch.searchRewriteStatus =
        rewrittenPrepared.searchParams.searchRewrite?.status;
      executedSearch.searchRewriteWarning =
        rewrittenPrepared.searchParams.searchRewrite?.warning;
      executedSearch.retrievalDebug.searchRewrite =
        rewrittenPrepared.searchParams.searchRewrite?.debug;
      if (executedSearch.searchRewriteWarning === "search_rewrite_failed") {
        executedSearch.searchQualityWarning ??= "search_quality_degraded";
      }
      if (executedSearch.retrievalDebug.timings) {
        executedSearch.retrievalDebug.timings.rewriteGateEscalationPreparationMs =
          escalationPreparationMs;
      }
      return { prepared, executedSearch };
    }

    prepared = rewrittenPrepared;
    const escalationExecutionStartedAt = Date.now();
    const broadenedSearch = yield* executePreparedSearchEffect(
      prepared,
      params.deps,
      {
        ...params.executionOptions,
        forceSemanticAnchorsUpfront: true,
        speculativePrefetch: escalationPrefetchSlot.prefetch,
      },
    );
    const merged = mergeDeepSearchCandidates(
      executedSearch,
      broadenedSearch,
      executedSearch.results.length + broadenedSearch.results.length,
    );
    executedSearch = {
      ...broadenedSearch,
      ...merged,
      retrievalDebug: {
        ...broadenedSearch.retrievalDebug,
        resultScores: merged.resultScores,
      },
    };
    executedSearch.retrievalDebug.uncertainRewriteRetrievalConfidence =
      retrievalConfidenceDebug;
    if (executedSearch.retrievalDebug.timings) {
      executedSearch.retrievalDebug.timings.rewriteGateFirstPassMs =
        firstPassMs;
      executedSearch.retrievalDebug.timings.rewriteGateEscalationPreparationMs =
        escalationPreparationMs;
      executedSearch.retrievalDebug.timings.rewriteGateEscalationExecutionMs =
        Date.now() - escalationExecutionStartedAt;
    }

    return { prepared, executedSearch };
  },
);

function mergeDeepSearchCandidates(
  primary: ExecutedPreparedSearchOutput,
  semantic: ExecutedPreparedSearchOutput,
  limit: number,
) {
  const results: SearchResultEntity[] = [];
  const seen = new Set<string>();
  for (
    let index = 0;
    index < Math.max(primary.results.length, semantic.results.length) &&
    results.length < limit;
    index += 1
  ) {
    for (const result of [primary.results[index], semantic.results[index]]) {
      if (result && !seen.has(result.id) && results.length < limit) {
        seen.add(result.id);
        results.push(result);
      }
    }
  }
  const mergeById = <T extends { id: string }>(first: T[], second: T[]) => [
    ...new Map([...second, ...first].map((item) => [item.id, item])).values(),
  ];
  const scores = new Map(
    [
      ...(semantic.retrievalDebug.resultScores ?? []),
      ...(primary.retrievalDebug.resultScores ?? []),
    ].map((score) => [score.resultId, score]),
  );
  const matches = new Map(
    [...primary.chunkMatches, ...semantic.chunkMatches]
      .filter((match) => seen.has(match.resultId))
      .map((match) => [
        `${match.resultId}:${match.contentEntityId}:${match.sourceContentEntityId}`,
        match,
      ]),
  );
  return {
    results,
    extraEntities: mergeById(primary.extraEntities, semantic.extraEntities),
    referencedEntities: mergeById(
      primary.referencedEntities,
      semantic.referencedEntities,
    ),
    referencedTags: mergeById(primary.referencedTags, semantic.referencedTags),
    referencesByContentEntityId: {
      ...semantic.referencesByContentEntityId,
      ...primary.referencesByContentEntityId,
    },
    chunkMatches: [...matches.values()],
    rankingMatchedChunksByResultId: {
      ...semantic.rankingMatchedChunksByResultId,
      ...primary.rankingMatchedChunksByResultId,
    },
    lexicalCoverageEvidenceByResultId: {
      ...semantic.lexicalCoverageEvidenceByResultId,
      ...primary.lexicalCoverageEvidenceByResultId,
    },
    resultScores: results.flatMap((result) => {
      const score = scores.get(result.id);
      return score ? [score] : [];
    }),
  };
}
