import { Effect, Result } from "effect";
import { normalizeSearchError } from "@app/common/features/search/utils/stream-search";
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
  OpenRouterCallOptions,
} from "../../open-router/types";
import type { ResolvedSearchRewriteDecision } from "./search-rewrite-decision";
import { isAiBillingError } from "../logic/search-rerank-logic";
import { getSearchRewritePipelineVersions } from "./search-configuration";
import type {
  SearchRewriteCacheContext,
  CachedSearchRewriteEntry,
} from "./search-rewrite-cache";
import {
  createDeterministicSearchRewrite,
  applyRewriteIntentHeuristics,
} from "./search-rewrite-intent";
import type {
  JevSearchClassification,
  SearchRewriteMetadata,
} from "../logic/types";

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

const attempt = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

const attemptPromise = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/**
 * A search that stops also stops its model calls. It then starts no fallback
 * and reports nothing. The write of a paid answer always finishes.
 */
export const resolveSearchRewritePlanning = (params: {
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
      options?: OpenRouterCallOptions,
    ) => Promise<SearchRewriteResult>;
    translateQuery?: (
      query: string,
      billingContext: OpenRouterBillingContext,
      options?: OpenRouterCallOptions,
    ) => Promise<string>;
  };
  cache?: SearchRewriteCacheContext;
  deferProviderRewriteOnCacheMiss?: boolean;
  classifyQuery?: (signal: AbortSignal) => Promise<JevSearchClassification>;
}): Effect.Effect<SearchRewritePlanningResult, unknown> =>
  Effect.gen(function* () {
    const planningStartedAt = Date.now();
    const timings: Omit<
      NonNullable<
        NonNullable<SearchRetrievalDebug["searchRewrite"]>["timings"]
      >,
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
    const applyHeuristics = (
      rewriteResult: SearchRewriteResult,
      startedAt = Date.now(),
    ) =>
      attempt(() => {
        const heuristicRewriteResult = applyRewriteIntentHeuristics(
          params.queryText,
          rewriteResult,
        );
        timings.normalizationMs = Date.now() - startedAt;
        return heuristicRewriteResult;
      });
    const buildRewriteFailureFallback = (
      error: unknown,
      jevClassification?: JevSearchClassification,
    ) =>
      Effect.gen(function* () {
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

        const heuristicRewriteResult = yield* applyHeuristics(
          deterministicRewriteResult,
        );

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
      });
    const writeCache = (
      cache: SearchRewriteCacheContext,
      entry: Parameters<SearchRewriteCacheContext["write"]>[0],
    ) =>
      Effect.suspend(() => {
        const startedAt = Date.now();
        return attemptPromise(() => cache.write(entry)).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              timings.cacheWriteMs = Date.now() - startedAt;
            }),
          ),
          Effect.result,
          Effect.uninterruptible,
        );
      });
    const storeRewrite = (
      rewriteResult: SearchRewriteResult,
      jevClassification?: JevSearchClassification,
    ) =>
      Effect.gen(function* () {
        const { cache } = params;
        if (!cache) return;
        const cacheWrite = yield* writeCache(cache, {
          rewriteResult,
          jevClassification,
        });
        if (Result.isSuccess(cacheWrite)) {
          cacheDiagnostic = {
            status: cacheDiagnostic?.status ?? "miss",
            key: cache.key,
            expiresAt: cacheWrite.success,
          };
          return;
        }
        const error = cacheWrite.failure;
        cacheDiagnostic = { status: "write_failed", key: cache.key };
        params.logger.warn(
          "Failed to write search rewrite cache; continuing with uncached rewrite",
          { error },
        );
        params.backendSentry.captureException(error, {
          context: "search:rewrite-cache-write-fallback",
          extras: {
            userId: cache.userId,
            cacheKey: cache.key,
            searchMode: cache.searchMode,
          },
        });
      });
    const askProviders = <A>(ask: (signal: AbortSignal) => Promise<A>) =>
      Effect.gen(function* () {
        const startedAt = Date.now();
        const { classifyQuery } = params;
        const [answer, classification] = yield* Effect.all(
          [
            attemptPromise(ask).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  timings.rewriteMs = Date.now() - startedAt;
                }),
              ),
              Effect.result,
            ),
            (classifyQuery
              ? attemptPromise(classifyQuery).pipe(
                  Effect.ensuring(
                    Effect.sync(() => {
                      timings.classificationMs = Date.now() - startedAt;
                    }),
                  ),
                )
              : Effect.succeed(undefined)
            ).pipe(Effect.result),
          ],
          { concurrency: "unbounded" },
        );
        timings.providerMs = Date.now() - startedAt;
        if (Result.isFailure(answer) && isAiBillingError(answer.failure)) {
          return yield* Effect.fail(answer.failure);
        }
        if (Result.isFailure(classification)) {
          return yield* Effect.fail(classification.failure);
        }
        return { answer, jevClassification: classification.success };
      });

    let cacheDiagnostic: SearchRewriteCacheDiagnostic | undefined;
    if (params.cache) {
      cacheDiagnostic = {
        status: "miss",
        key: params.cache.key,
      };
      let cachedRewrite: CachedSearchRewriteEntry | null = null;
      const { cache } = params;
      const cacheReadStartedAt = Date.now();
      const cacheRead = yield* Effect.result(
        attemptPromise(() => cache.read()),
      );
      timings.cacheReadMs = Date.now() - cacheReadStartedAt;
      if (Result.isSuccess(cacheRead)) {
        cachedRewrite = cacheRead.success;
      } else {
        const error = cacheRead.failure;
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
        const { rewriteResult: storedRewriteResult } = cachedRewrite;
        const normalizedRewriteResult = yield* attempt(() =>
          normalizeSearchRewriteResult(storedRewriteResult),
        );
        let jevClassification = cachedRewrite.jevClassification;
        let expiresAt = cachedRewrite.expiresAt;
        if (!jevClassification && params.classifyQuery) {
          const providerStartedAt = Date.now();
          jevClassification = yield* attemptPromise(params.classifyQuery);
          const classificationMs = Date.now() - providerStartedAt;
          timings.providerMs = classificationMs;
          timings.classificationMs = classificationMs;
          const cacheWrite = yield* writeCache(cache, {
            rewriteResult: normalizedRewriteResult,
            jevClassification,
          });
          if (Result.isSuccess(cacheWrite)) {
            expiresAt = cacheWrite.success;
          } else {
            const error = cacheWrite.failure;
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
        const heuristicRewriteResult = yield* applyHeuristics(
          normalizedRewriteResult,
        );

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
      const heuristicRewriteResult = yield* applyHeuristics(
        deterministicRewriteResult,
      );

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
      const heuristicRewriteResult = yield* applyHeuristics(
        deterministicRewriteResult,
      );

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
      let paidRewrite: SearchRewriteResult | undefined;
      const { answer, jevClassification } = yield* askProviders(
        async (signal) => {
          paidRewrite = await params.openRouter.rewriteSearchQuery!(
            params.queryText,
            params.billingContext,
            { signal },
          );
          return paidRewrite;
        },
      ).pipe(
        // The classification stopped or failed. The next search asks only for it.
        Effect.onError(() =>
          Effect.suspend(() => {
            if (!paidRewrite) return Effect.void;
            const { fallback: _fallback, ...rewriteResult } = paidRewrite;
            return attempt(() =>
              normalizeSearchRewriteResult(rewriteResult),
            ).pipe(Effect.flatMap(storeRewrite), Effect.ignore);
          }),
        ),
      );
      if (Result.isFailure(answer)) {
        return yield* buildRewriteFailureFallback(
          answer.failure,
          jevClassification,
        );
      }

      const { fallback: rewriteFallback, ...llmRewriteResult } = answer.success;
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
      const normalizationStartedAt = Date.now();
      const normalizedRewriteResult = yield* attempt(() =>
        normalizeSearchRewriteResult(llmRewriteResult),
      );
      const heuristicRewriteResult = yield* applyHeuristics(
        normalizedRewriteResult,
        normalizationStartedAt,
      );
      yield* storeRewrite(normalizedRewriteResult, jevClassification);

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
      const { answer, jevClassification } = yield* askProviders((signal) =>
        params.openRouter.translateQuery!(
          params.queryText,
          params.billingContext,
          { signal },
        ),
      );
      if (Result.isFailure(answer)) {
        return yield* buildRewriteFailureFallback(
          answer.failure,
          jevClassification,
        );
      }

      const legacyRewriteResult = {
        embeddingQuery: answer.success,
        detectedContentTypes: [],
      };
      const normalizationStartedAt = Date.now();
      const normalizedRewriteResult = yield* attempt(() =>
        normalizeSearchRewriteResult(legacyRewriteResult),
      );
      const heuristicRewriteResult = yield* applyHeuristics(
        normalizedRewriteResult,
        normalizationStartedAt,
      );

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

    const heuristicRewriteResult = yield* applyHeuristics(
      deterministicRewriteResult,
    );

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
  });
