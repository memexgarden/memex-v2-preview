import { SEARCH_INTENT_HEURISTICS_VERSION } from "@app/common/features/search/utils/search-intent-heuristics";
import type { resolveHybridSearchRankingConfig } from "@app/common/features/core/utils/search/search-ranking-config";
import {
  resolveQueryRewriteModel,
  SEARCH_REWRITE_SEED,
  SEARCH_REWRITE_PROMPT_VERSION,
  SEARCH_REWRITE_SCHEMA_VERSION,
  SEARCH_REWRITE_PARSER_VERSION,
} from "../../open-router/types";
import { getEnv } from "../../core/utils/env";
import { parseSearchRewriteDecisionMode } from "./search-rewrite-decision";
import { applySearchRankingExperimentConfig as applySearchRankingExperimentConfigOverride } from "./search-ranking-experiments";
import {
  OPENROUTER_JEV_MODEL,
  DEFAULT_TYPESAFE_MODEL,
} from "../../typesafe/types";
import { SEARCH_JEV_CLASSIFICATION_VERSION } from "../logic/jev-search-query-classification-logic";
import type { SearchRetrievalConfiguration } from "../logic/types";

export const applySearchRankingExperimentConfig = (
  config: ReturnType<typeof resolveHybridSearchRankingConfig>,
): ReturnType<typeof resolveHybridSearchRankingConfig> =>
  applySearchRankingExperimentConfigOverride({
    config,
    environment: {
      ftsParentAggregation: getEnv("SEARCH_FTS_PARENT_AGGREGATION"),
      ftsRemainderDiscount: getEnv("SEARCH_FTS_REMAINDER_DISCOUNT"),
      ftsLengthNormalization: getEnv("SEARCH_FTS_LENGTH_NORMALIZATION"),
      ftsLengthNormalizationStrength: getEnv(
        "SEARCH_FTS_LENGTH_NORMALIZATION_STRENGTH",
      ),
      ftsLengthNormalizationMinFactor: getEnv(
        "SEARCH_FTS_LENGTH_NORMALIZATION_MIN_FACTOR",
      ),
    },
  });

export const isSearchRewriteCacheEnabled = (): boolean =>
  !["disabled", "false", "0"].includes(
    getEnv("SEARCH_REWRITE_CACHE_ENABLED").trim().toLowerCase(),
  );

export const getSearchRewriteDecisionMode = () =>
  parseSearchRewriteDecisionMode(getEnv("SEARCH_REWRITE_DECISION_MODE"));

export const shouldIncludeSearchTimingDebug = (): boolean =>
  getEnv("NODE_ENV") !== "production" && getEnv("APP_ENV") !== "production";

export const getSearchRewritePipelineVersions = () => ({
  model: resolveQueryRewriteModel(getEnv("SEARCH_QUERY_REWRITE_MODEL")),
  seed: SEARCH_REWRITE_SEED,
  prompt: SEARCH_REWRITE_PROMPT_VERSION,
  schema: SEARCH_REWRITE_SCHEMA_VERSION,
  parser: SEARCH_REWRITE_PARSER_VERSION,
  heuristics: SEARCH_INTENT_HEURISTICS_VERSION,
  jevClassification: SEARCH_JEV_CLASSIFICATION_VERSION,
  jevOpenRouterModel: OPENROUTER_JEV_MODEL,
  jevTypeSafeModel: getEnv("TYPESAFE_MODEL").trim() || DEFAULT_TYPESAFE_MODEL,
});

export const getSearchRetrievalConfiguration =
  (): SearchRetrievalConfiguration => ({
    collection: getEnv("QDRANT_COLLECTION"),
  });
