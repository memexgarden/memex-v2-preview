import type {
  EmbeddingFailureReason,
  SearchRewriteStatus,
  SearchRewriteWarning,
} from "@app/common/features/search/search-warnings";

export type SearchRetrievalTimings = {
  embeddingStrategy?:
    | "separate_parallel"
    | "combined_batch"
    | "query_only"
    | "retrieval_first_escalation";
  basePreparationMs?: number;
  rewritePreparationMs?: number;
  deterministicPlanningMs?: number;
  requestPreparationMs?: number;
  embeddingPreparationMs?: number;
  retrievalMs?: number;
  resultHydrationMs?: number;
  executionMs?: number;
  rewriteGateFirstPassMs?: number;
  rewriteGateEscalationPreparationMs?: number;
  rewriteGateEscalationExecutionMs?: number;
  postRetrievalRankingMs?: number;
  pageHydrationMs?: number;
  rerankMs?: number;
  chunkContextMs?: number;
  relatedEntityHydrationMs?: number;
  responseAssemblyMs?: number;
  pageReadyMs?: number;
  sessionPersistenceMs?: number;
  totalMs?: number;
};

export type SearchRewriteDebug = {
  status: SearchRewriteStatus;
  warning?: SearchRewriteWarning;
  originalQuery: string;
  failureReason?: string;
  decision?: {
    mode: "always" | "shadow" | "selective";
    version: string;
    classification: "skip" | "rewrite" | "uncertain";
    reason: string;
    effectiveAction: "rewrite" | "skip";
    explicitOverride?: boolean;
    cacheHitPreventedSkip?: boolean;
    retrievalFirst?: boolean;
  };
  cache?: {
    status: "hit" | "miss" | "read_failed" | "write_failed";
    key: string;
    expiresAt?: string;
  };
  timings?: {
    cacheReadMs?: number;
    providerMs?: number;
    rewriteMs?: number;
    classificationMs?: number;
    cacheWriteMs?: number;
    normalizationMs?: number;
    totalMs: number;
  };
  llmRewriteResult?: unknown;
  normalizedRewriteResult?: unknown;
  heuristicRewriteResult?: unknown;
  jevClassification?: {
    model: string;
    source?: "openrouter" | "typesafe";
    probabilities: {
      queryIntent: Record<string, number>;
      platform: Record<string, number>;
      mediaKind: Record<string, number>;
      contentTypes: Record<string, number>;
    };
  };
  versions: Record<string, string | number>;
};

export type UncertainRewriteRetrievalConfidence = {
  version: string;
  minimumStrongTermCoverage: number;
  minimumStrongNormalizedFtsScore: number;
  minimumStrongNormalizedVectorScore: number;
  minimumCrossChannelFtsScore: number;
  minimumCrossChannelVectorScore: number;
  decisionReason:
    | "strong_term_coverage"
    | "strong_cross_channel_agreement"
    | "weak_term_coverage"
    | "weak_lexical_evidence"
    | "weak_semantic_evidence"
    | "missing_ranking_evidence"
    | "no_results";
  outcome: "not_escalated" | "escalated" | "rewrite_failed";
  firstPass: {
    resultCount: number;
    queryTermCount: number;
    topCoveredTermCount?: number;
    topTermCoverage?: number;
    topNormalizedFtsScore?: number;
    topNormalizedVectorScore?: number;
  };
};

export type SemanticAnchorRetrievalConfidence = {
  version: string;
  maximumWeakTopWeightedAnchorEvidence: number;
  decisionReason:
    | "strong_top_anchor_evidence"
    | "weak_top_anchor_evidence"
    | "missing_ranking_evidence"
    | "no_results";
  outcome:
    | "not_escalated"
    | "escalated"
    | "anchor_generation_failed"
    | "anchor_retrieval_failed";
  firstPass: {
    resultCount: number;
    topWeightedAnchorEvidence?: number;
    topExactAnchorWeight?: number;
    topExactPhraseWeight?: number;
    topNormalizedFtsScore?: number;
    durationMs?: number;
  };
  escalation?: {
    embeddingDurationMs?: number;
    retrievalDurationMs?: number;
  };
};

export type ParentChildGroupingDebug = {
  mode: "disabled" | "shadow" | "enabled";
  version: string;
  evidenceBearingResultCount: number;
  annotationEvidenceResultCount: number;
  linkedPairCount: number;
  evidenceComparedPairCount: number;
  candidatePairCount: number;
  pairs: Array<{
    annotationResultId: string;
    parentResultId: string;
    keptResultId: string;
    suppressedResultId?: string;
  }>;
};

export type LexicalTermCoverageBoostDebug = {
  source?: "post_retrieval" | "sql_pre_pagination";
  queryTerms: string[];
  applied: boolean;
  preservedTopResultId?: string;
  results: Array<{
    resultId: string;
    beforeRank: number;
    afterRank: number;
    coveredTerms: string[];
    coverage: number;
    documentCoverage?: number;
    matchedEvidenceCoverage?: number;
    adjustedRankScore: number;
  }>;
};

export type AnnotationSiblingSpecificityBoostDebug = {
  applied: boolean;
  groups: Array<{
    parentContentIds: string[];
    beforeResultIds: string[];
    afterResultIds: string[];
  }>;
};

export type SemanticEmbeddingDebug = {
  requested: boolean;
  generated: boolean;
  durationMs?: number;
  failureReason?: "missing_semantic_query" | EmbeddingFailureReason;
};

export type SemanticAnchorEmbeddingsDebug = {
  requested: boolean;
  generated: boolean;
  count: number;
  texts: string[];
  durationMs?: number;
  failureReason?: EmbeddingFailureReason;
};
