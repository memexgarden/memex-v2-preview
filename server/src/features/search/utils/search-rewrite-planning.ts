import { normalizeSearchError } from "@app/common/features/search/logic";
import type {
  SearchRewriteWarning,
  SearchRetrievalDebug,
} from "@app/common/features/cloud-functions/services/types";
import { isMissingOpenRouterConfigError } from "./embedding-failure";
import { normalizeSearchRewriteResult } from "./search-rewrite-normalization";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  SearchRewriteResult,
  OpenRouterBillingContext,
} from "../../open-router/types";
import type { ResolvedSearchRewriteDecision } from "./search-rewrite-decision";
import { isAiBillingError } from "../logic/search-rerank-logic";
import type { JevSearchClassification } from "../logic/jev-search-query-classification-logic";
import type { SearchRewriteMetadata } from "./search-request-types";
import { getSearchRewritePipelineVersions } from "./search-configuration";
import type {
  SearchRewriteCacheContext,
  CachedSearchRewriteEntry,
} from "./search-rewrite-cache";
import {
  createDeterministicSearchRewrite,
  applyRewriteIntentHeuristics,
} from "./search-rewrite-intent";

type SearchRewritePlanningResult = {
  rewriteResult: SearchRewriteResult;
  plannerApplied: boolean;
  jevClassification?: JevSearchClassification;
  metadata: SearchRewriteMetadata;
};

type SearchRewriteCacheDiagnostic = NonNullable<
  NonNullable<SearchRewriteMetadata["debug"]>["cache"]
>;

const createSearchRewriteMetadata = (params: {
  status: SearchRewriteMetadata["status"];
  warning?: SearchRewriteWarning;
  originalQuery: string;
  failureReason?: string;
  decision: ResolvedSearchRewriteDecision;
  cache?: SearchRewriteCacheDiagnostic;
  llmRewriteResult?: SearchRewriteResult;
  normalizedRewriteResult?: SearchRewriteResult;
  heuristicRewriteResult: SearchRewriteResult;
  timings?: NonNullable<SearchRetrievalDebug["searchRewrite"]>["timings"];
}): SearchRewriteMetadata => ({
  status: params.status,
  warning: params.warning,
  debug: {
    status: params.status,
    warning: params.warning,
    originalQuery: params.originalQuery,
    failureReason: params.failureReason,
    decision: params.decision,
    cache: params.cache,
    timings: params.timings,
    llmRewriteResult: params.llmRewriteResult,
    normalizedRewriteResult: params.normalizedRewriteResult,
    heuristicRewriteResult: params.heuristicRewriteResult,
    versions: getSearchRewritePipelineVersions(),
  },
});

export const resolveSearchRewritePlanning = async (params: {
  logger: FunctionHandlerDeps["services"]["logger"];
  backendSentry: FunctionHandlerDeps["services"]["backendSentry"];
  queryText: string;
  shouldRewriteQuery: boolean;
  decision: ResolvedSearchRewriteDecision;
  billingContext: OpenRouterBillingContext;
  openRouter: {
    rewriteSearchQuery?: (
      query: string,
      billingContext: OpenRouterBillingContext,
    ) => Promise<SearchRewriteResult>;
    translateQuery?: (
      query: string,
      billingContext: OpenRouterBillingContext,
    ) => Promise<string>;
  };
  cache?: SearchRewriteCacheContext;
  deferProviderRewriteOnCacheMiss?: boolean;
  classifyQuery?: () => Promise<JevSearchClassification>;
}): Promise<SearchRewritePlanningResult> => {
  const planningStartedAt = Date.now();
  const timings: Omit<
    NonNullable<NonNullable<SearchRetrievalDebug["searchRewrite"]>["timings"]>,
    "totalMs"
  > = {};
  const createPlanningMetadata = (
    metadataParams: Omit<
      Parameters<typeof createSearchRewriteMetadata>[0],
      "timings"
    >,
  ): SearchRewriteMetadata =>
    createSearchRewriteMetadata({
      ...metadataParams,
      timings: {
        ...timings,
        totalMs: Date.now() - planningStartedAt,
      },
    });
  const deterministicRewriteResult = createDeterministicSearchRewrite(
    params.queryText,
  );
  const buildRewriteFailureFallback = (
    error: unknown,
    jevClassification?: JevSearchClassification,
  ): SearchRewritePlanningResult => {
    if (timings.providerMs == null) {
      timings.providerMs =
        Date.now() - (providerStartedAt ?? planningStartedAt);
    }
    const missingConfig = isMissingOpenRouterConfigError(error);
    const warning: SearchRewriteWarning = missingConfig
      ? "search_rewrite_unavailable"
      : "search_rewrite_failed";
    const status: SearchRewriteMetadata["status"] = missingConfig
      ? "llm_unavailable_fallback"
      : "llm_failed_fallback";
    const failureReason = normalizeSearchError(error);

    params.logger.warn(
      "Search rewrite failed; falling back to deterministic query cleanup",
      { error, failureReason },
    );
    if (!missingConfig) {
      params.backendSentry.captureException(error, {
        context: "search:rewrite-deterministic-fallback",
        extras: { failureReason },
      });
    }

    const normalizationStartedAt = Date.now();
    const heuristicRewriteResult = applyRewriteIntentHeuristics(
      params.queryText,
      deterministicRewriteResult,
    );
    timings.normalizationMs = Date.now() - normalizationStartedAt;

    return {
      rewriteResult: heuristicRewriteResult,
      plannerApplied: false,
      ...(jevClassification ? { jevClassification } : {}),
      metadata: createPlanningMetadata({
        status,
        warning,
        originalQuery: params.queryText,
        decision: params.decision,
        failureReason,
        cache: cacheDiagnostic,
        heuristicRewriteResult,
      }),
    };
  };
  let cacheReadStartedAt: number | undefined;
  let providerStartedAt: number | undefined;
  let cacheWriteStartedAt: number | undefined;

  let cacheDiagnostic: SearchRewriteCacheDiagnostic | undefined;
  if (params.cache) {
    cacheDiagnostic = {
      status: "miss",
      key: params.cache.key,
    };
    let cachedRewrite: CachedSearchRewriteEntry | null = null;
    try {
      cacheReadStartedAt = Date.now();
      cachedRewrite = await params.cache.read();
      timings.cacheReadMs = Date.now() - cacheReadStartedAt;
    } catch (error) {
      if (timings.cacheReadMs == null) {
        timings.cacheReadMs =
          Date.now() - (cacheReadStartedAt ?? planningStartedAt);
      }
      cacheDiagnostic = {
        status: "read_failed",
        key: params.cache.key,
      };
      params.logger.warn(
        "Failed to read search rewrite cache; continuing with provider rewrite",
        { error },
      );
      params.backendSentry.captureException(error, {
        context: "search:rewrite-cache-read-fallback",
        extras: {
          userId: params.cache.userId,
          cacheKey: params.cache.key,
          searchMode: params.cache.searchMode,
        },
      });
    }

    if (cachedRewrite) {
      const normalizedRewriteResult = normalizeSearchRewriteResult(
        cachedRewrite.rewriteResult,
      );
      let jevClassification = cachedRewrite.jevClassification;
      let expiresAt = cachedRewrite.expiresAt;
      if (!jevClassification && params.classifyQuery) {
        providerStartedAt = Date.now();
        jevClassification = await params.classifyQuery();
        const classificationMs = Date.now() - providerStartedAt;
        timings.providerMs = classificationMs;
        timings.classificationMs = classificationMs;
        try {
          cacheWriteStartedAt = Date.now();
          expiresAt = await params.cache.write({
            rewriteResult: normalizedRewriteResult,
            jevClassification,
          });
          timings.cacheWriteMs = Date.now() - cacheWriteStartedAt;
        } catch (error) {
          if (timings.cacheWriteMs == null) {
            timings.cacheWriteMs =
              Date.now() - (cacheWriteStartedAt ?? planningStartedAt);
          }
          params.logger.warn(
            "Failed to refresh search rewrite cache with Jev classification; continuing with cached rewrite",
            { error },
          );
          params.backendSentry.captureException(error, {
            context: "search:rewrite-cache-jev-backfill-fallback",
            extras: {
              userId: params.cache.userId,
              cacheKey: params.cache.key,
              searchMode: params.cache.searchMode,
            },
          });
        }
      }
      const normalizationStartedAt = Date.now();
      const heuristicRewriteResult = applyRewriteIntentHeuristics(
        params.queryText,
        normalizedRewriteResult,
      );
      timings.normalizationMs = Date.now() - normalizationStartedAt;

      return {
        rewriteResult: heuristicRewriteResult,
        plannerApplied: true,
        ...(jevClassification ? { jevClassification } : {}),
        metadata: createPlanningMetadata({
          status: "llm_succeeded",
          originalQuery: params.queryText,
          decision: {
            ...params.decision,
            effectiveAction: "rewrite",
            ...(params.shouldRewriteQuery
              ? {}
              : { cacheHitPreventedSkip: true }),
          },
          cache: {
            status: "hit",
            key: params.cache.key,
            expiresAt,
          },
          llmRewriteResult: cachedRewrite.rewriteResult,
          normalizedRewriteResult,
          heuristicRewriteResult,
        }),
      };
    }
  }

  if (!params.shouldRewriteQuery) {
    const normalizationStartedAt = Date.now();
    const heuristicRewriteResult = applyRewriteIntentHeuristics(
      params.queryText,
      deterministicRewriteResult,
    );
    timings.normalizationMs = Date.now() - normalizationStartedAt;

    return {
      rewriteResult: heuristicRewriteResult,
      plannerApplied: false,
      metadata: createPlanningMetadata({
        status: "not_requested",
        originalQuery: params.queryText,
        decision: params.decision,
        cache: cacheDiagnostic,
        heuristicRewriteResult,
      }),
    };
  }

  if (params.deferProviderRewriteOnCacheMiss) {
    const normalizationStartedAt = Date.now();
    const heuristicRewriteResult = applyRewriteIntentHeuristics(
      params.queryText,
      deterministicRewriteResult,
    );
    timings.normalizationMs = Date.now() - normalizationStartedAt;

    return {
      rewriteResult: heuristicRewriteResult,
      plannerApplied: false,
      metadata: createPlanningMetadata({
        status: "not_requested",
        originalQuery: params.queryText,
        decision: {
          ...params.decision,
          effectiveAction: "skip",
          retrievalFirst: true,
        },
        cache: cacheDiagnostic,
        heuristicRewriteResult,
      }),
    };
  }

  if (typeof params.openRouter.rewriteSearchQuery === "function") {
    const startedAt = Date.now();
    providerStartedAt = startedAt;
    const rewritePromise = Promise.resolve()
      .then(() =>
        params.openRouter.rewriteSearchQuery!(
          params.queryText,
          params.billingContext,
        ),
      )
      .finally(() => {
        timings.rewriteMs = Date.now() - startedAt;
      });
    const jevPromise = params.classifyQuery
      ? Promise.resolve()
          .then(() => params.classifyQuery!())
          .finally(() => {
            timings.classificationMs = Date.now() - startedAt;
          })
      : Promise.resolve(undefined);
    const [rewriteOutcome, jevOutcome] = await Promise.allSettled([
      rewritePromise,
      jevPromise,
    ]);
    timings.providerMs = Date.now() - startedAt;
    if (rewriteOutcome.status === "rejected") {
      if (isAiBillingError(rewriteOutcome.reason)) {
        throw rewriteOutcome.reason;
      }
      if (jevOutcome.status === "rejected") {
        throw jevOutcome.reason;
      }
      return buildRewriteFailureFallback(
        rewriteOutcome.reason,
        jevOutcome.value,
      );
    }
    if (jevOutcome.status === "rejected") {
      throw jevOutcome.reason;
    }

    const { fallback: rewriteFallback, ...llmRewriteResult } =
      rewriteOutcome.value;
    if (rewriteFallback) {
      const primaryFailureReason = normalizeSearchError(
        rewriteFallback.primaryError,
      );
      params.logger.warn(
        "Search rewrite primary model failed; succeeded with fallback model",
        {
          primaryModel: rewriteFallback.primaryModel,
          fallbackModel: rewriteFallback.fallbackModel,
          error: rewriteFallback.primaryError,
          primaryFailureReason,
        },
      );
      params.backendSentry.captureException(rewriteFallback.primaryError, {
        context: "search:rewrite-model-fallback",
        tags: {
          degraded: "true",
          primaryModel: rewriteFallback.primaryModel,
          fallbackModel: rewriteFallback.fallbackModel,
        },
        extras: {
          primaryModel: rewriteFallback.primaryModel,
          fallbackModel: rewriteFallback.fallbackModel,
          failureReason: primaryFailureReason,
        },
      });
    }
    const jevClassification = jevOutcome.value;
    const normalizationStartedAt = Date.now();
    const normalizedRewriteResult =
      normalizeSearchRewriteResult(llmRewriteResult);
    const heuristicRewriteResult = applyRewriteIntentHeuristics(
      params.queryText,
      normalizedRewriteResult,
    );
    timings.normalizationMs = Date.now() - normalizationStartedAt;
    if (params.cache) {
      try {
        cacheWriteStartedAt = Date.now();
        const expiresAt = await params.cache.write({
          rewriteResult: normalizedRewriteResult,
          jevClassification,
        });
        timings.cacheWriteMs = Date.now() - cacheWriteStartedAt;
        cacheDiagnostic = {
          status: cacheDiagnostic?.status ?? "miss",
          key: params.cache.key,
          expiresAt,
        };
      } catch (error) {
        if (timings.cacheWriteMs == null) {
          timings.cacheWriteMs =
            Date.now() - (cacheWriteStartedAt ?? planningStartedAt);
        }
        cacheDiagnostic = {
          status: "write_failed",
          key: params.cache.key,
        };
        params.logger.warn(
          "Failed to write search rewrite cache; continuing with uncached rewrite",
          { error },
        );
        params.backendSentry.captureException(error, {
          context: "search:rewrite-cache-write-fallback",
          extras: {
            userId: params.cache.userId,
            cacheKey: params.cache.key,
            searchMode: params.cache.searchMode,
          },
        });
      }
    }

    return {
      rewriteResult: heuristicRewriteResult,
      plannerApplied: true,
      ...(jevClassification ? { jevClassification } : {}),
      metadata: createPlanningMetadata({
        status: "llm_succeeded",
        originalQuery: params.queryText,
        decision: params.decision,
        cache: cacheDiagnostic,
        llmRewriteResult,
        normalizedRewriteResult,
        heuristicRewriteResult,
      }),
    };
  }

  if (typeof params.openRouter.translateQuery === "function") {
    const startedAt = Date.now();
    providerStartedAt = startedAt;
    const translatePromise = Promise.resolve()
      .then(() =>
        params.openRouter.translateQuery!(
          params.queryText,
          params.billingContext,
        ),
      )
      .finally(() => {
        timings.rewriteMs = Date.now() - startedAt;
      });
    const jevPromise = params.classifyQuery
      ? Promise.resolve()
          .then(() => params.classifyQuery!())
          .finally(() => {
            timings.classificationMs = Date.now() - startedAt;
          })
      : Promise.resolve(undefined);
    const [translateOutcome, jevOutcome] = await Promise.allSettled([
      translatePromise,
      jevPromise,
    ]);
    timings.providerMs = Date.now() - startedAt;
    if (translateOutcome.status === "rejected") {
      if (isAiBillingError(translateOutcome.reason)) {
        throw translateOutcome.reason;
      }
      if (jevOutcome.status === "rejected") {
        throw jevOutcome.reason;
      }
      return buildRewriteFailureFallback(
        translateOutcome.reason,
        jevOutcome.value,
      );
    }
    if (jevOutcome.status === "rejected") {
      throw jevOutcome.reason;
    }

    const legacyRewriteResult = {
      embeddingQuery: translateOutcome.value,
      detectedContentTypes: [],
    };
    const jevClassification = jevOutcome.value;
    const normalizationStartedAt = Date.now();
    const normalizedRewriteResult =
      normalizeSearchRewriteResult(legacyRewriteResult);
    const heuristicRewriteResult = applyRewriteIntentHeuristics(
      params.queryText,
      normalizedRewriteResult,
    );
    timings.normalizationMs = Date.now() - normalizationStartedAt;

    return {
      rewriteResult: heuristicRewriteResult,
      plannerApplied: true,
      ...(jevClassification ? { jevClassification } : {}),
      metadata: createPlanningMetadata({
        status: "legacy_translate_succeeded",
        originalQuery: params.queryText,
        decision: params.decision,
        cache: cacheDiagnostic,
        llmRewriteResult: legacyRewriteResult,
        normalizedRewriteResult,
        heuristicRewriteResult,
      }),
    };
  }

  const normalizationStartedAt = Date.now();
  const heuristicRewriteResult = applyRewriteIntentHeuristics(
    params.queryText,
    deterministicRewriteResult,
  );
  timings.normalizationMs = Date.now() - normalizationStartedAt;

  return {
    rewriteResult: heuristicRewriteResult,
    plannerApplied: false,
    metadata: createPlanningMetadata({
      status: "deterministic_only",
      originalQuery: params.queryText,
      decision: params.decision,
      cache: cacheDiagnostic,
      heuristicRewriteResult,
    }),
  };
};
