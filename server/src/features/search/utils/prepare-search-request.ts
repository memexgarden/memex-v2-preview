import { prepareSearchRequestBase } from "@app/common/features/search/utils/prepare-search-request";
import { Effect } from "effect";
import {
  type NamedEntityQueryMention,
  NAMED_ENTITY_QUERY_POLICY_VERSION,
} from "@app/common/features/named-entities/types";
import { normalizeNamedEntityQueryMentions } from "@app/common/features/core/utils/search/named-entity-query-mentions";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { SearchMediaIntentFilters } from "@app/common/features/search/types";
import { intersectSearchDateFilter } from "@app/common/features/core/utils/search/search-query-date-filter";
import {
  isLikelyNaturalLanguageSearchQuery,
  countSearchQueryTerms,
} from "@app/common/features/search/utils";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";
import { isReadOnlyDemoSearch } from "./resolve-effective-search-user";
import { hasJevKeyEffect } from "./has-jev-key";
import { isSearchRewriteResult } from "./search-rewrite-normalization";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { SearchRewriteResult } from "../../open-router/types";
import { resolveSearchRewriteDecision } from "./search-rewrite-decision";
import type { SearchPreparationTimingsCallback } from "./search-server-timing";
import { buildQdrantSearchScopeKey } from "./qdrant-scope-key";
import {
  type CompiledSearchPlan,
  buildCompiledSearchPlan,
} from "./compiled-search-plan";
import {
  getSearchRewriteDecisionMode,
  isSearchRewriteCacheEnabled,
  shouldIncludeSearchTimingDebug,
} from "./search-configuration";
import { buildSearchRewriteCacheContext } from "./search-rewrite-cache";
import {
  applyRewriteIntentHeuristics,
  resolveDetectedSearchFilters,
  resolveIntentAwareSearchText,
} from "./search-rewrite-intent";
import { resolveSearchRewritePlanning } from "./search-rewrite-planning";
import { suppressUnhandledRejection } from "./promise-tracking";
import {
  type SpeculativeSearchPrefetchSlot,
  startSpeculativeQdrantSearchScope,
  buildSpeculativeQdrantScopePayload,
  type SpeculativeSearchPrefetch,
  rememberSpeculativePrefetch,
} from "./search-prefetch";
import {
  type SpeculativeQueryEmbeddingHandle,
  normalizeSpeculativeEmbeddingQueryText,
  startSpeculativeQueryEmbedding,
} from "./search-query-embedding";
import {
  resolveNamedEntitySearchAccess,
  resolveQueryNamedEntitiesEffect,
} from "./named-entity-search";
import type {
  PreResolvedQdrantSearchScope,
  SearchContentInput,
  SearchRewriteMetadata,
} from "../logic/types";

function prepareLexicalSearchRequestEffect(
  input: SearchContentInput,
  deps: FunctionHandlerDeps,
  userId: string,
  namedEntityIndexingEnabled: boolean | undefined,
): Effect.Effect<PreparedSearchRequest, unknown> {
  return Effect.gen(function* () {
    const { requiresServerSideSearchPrep: _, ...prepared } = yield* readEffect(
      () =>
        prepareSearchRequestBase(
          {
            userId,
            getTagIdsByName: (resolvedUserId, tagNames) =>
              deps.storage.pageInteractions.getTagIdsByName(
                resolvedUserId,
                tagNames,
              ),
          },
          input,
        ),
    );
    if (!namedEntityIndexingEnabled) {
      prepared.searchParams.peopleSearchTerms = [];
    }
    prepared.searchParams.filters = yield* readEffect((signal) =>
      deps.searchWorkflow.resolveSearchFilterViewKeywords({
        userId,
        filters: prepared.searchParams.filters,
        signal,
      }),
    );
    return prepared;
  });
}

/**
 * The preparation of a keyword-mode search, which skips query rewriting and
 * embeddings but still looks up the keyword rules of saved views in Qdrant.
 */
export function prepareLexicalSearchRequest(
  input: SearchContentInput,
  deps: FunctionHandlerDeps,
  userId: string,
  namedEntityIndexingEnabled: boolean | undefined,
): Promise<PreparedSearchRequest> {
  return runBoundaryEffect(
    prepareLexicalSearchRequestEffect(
      input,
      deps,
      userId,
      namedEntityIndexingEnabled,
    ),
    { signal: deps.request?.signal },
  );
}

type PrepareSearchRequestOptions = {
  deferUncertainRewrite?: boolean;
  namedEntityIndexingEnabled?: boolean;
  speculativePrefetchSlot?: SpeculativeSearchPrefetchSlot;
  existingQueryEmbedding?: SpeculativeQueryEmbeddingHandle;
  existingScope?: PreResolvedQdrantSearchScope;
  onPreparationTimings?: SearchPreparationTimingsCallback;
};

function prepareSearchRequestEffect(
  input: SearchContentInput,
  deps: FunctionHandlerDeps,
  options?: PrepareSearchRequestOptions,
): Effect.Effect<PreparedSearchRequest, unknown> {
  return Effect.gen(function* () {
    const preparationStartedAt = Date.now();
    const { services, userId, storage } = deps;
    if (!userId) {
      return yield* Effect.fail(new Error("User not authenticated"));
    }

    const basePreparationStartedAt = Date.now();
    const basePrepared = yield* Effect.tryPromise({
      try: () =>
        prepareSearchRequestBase(
          {
            userId,
            getTagIdsByName: (resolvedUserId, tagNames) =>
              storage.pageInteractions.getTagIdsByName(
                resolvedUserId,
                tagNames,
              ),
          },
          input,
        ),
      catch: (error) => error,
    });
    basePrepared.searchParams.filters = yield* Effect.tryPromise({
      try: (signal) =>
        deps.searchWorkflow.resolveSearchFilterViewKeywords({
          userId,
          filters: basePrepared.searchParams.filters,
          signal,
        }),
      catch: (error) => error,
    });
    const basePreparationMs = Date.now() - basePreparationStartedAt;
    let rewritePreparationMs = 0;
    let deterministicPlanningMs = 0;

    let resolvedContentTypes = basePrepared.searchParams.filters.contentTypes;
    let mediaIntent: SearchMediaIntentFilters | undefined;
    const queryText = basePrepared.searchParams.queryText;
    let resolvedQueryText = queryText;
    let resolvedQueryTextMatchMode =
      basePrepared.searchParams.queryTextMatchMode ?? "OR";
    let strictIntentApplied = basePrepared.searchParams.strictIntentApplied;
    let intentConfidence = basePrepared.searchParams.intentConfidence;
    let anchorGroups = basePrepared.searchParams.anchorGroups;
    let phraseGroups = basePrepared.searchParams.phraseGroups;
    let compiledSearchPlan: CompiledSearchPlan | undefined;
    let searchRewrite: SearchRewriteMetadata | undefined;
    let queryDateFilter: SearchRewriteResult["dateFilter"];
    let namedEntityMentions: NamedEntityQueryMention[] | undefined;

    yield* Effect.try({
      try: () => deps.request?.signal?.throwIfAborted(),
      catch: (error) => error,
    });
    const isHybridNonEmptyQuery =
      Boolean(queryText) && basePrepared.searchMode === "hybrid";
    const namedEntityIndexingEnabledPromise =
      options?.namedEntityIndexingEnabled == null &&
      (isHybridNonEmptyQuery ||
        basePrepared.searchParams.peopleSearchTerms.length > 0 ||
        input.namedEntityIds?.length)
        ? suppressUnhandledRejection(
            resolveNamedEntitySearchAccess(input, deps, userId),
          )
        : undefined;
    const normalizedRawQueryText = queryText
      ? normalizeSpeculativeEmbeddingQueryText(queryText)
      : "";
    const speculativeQueryEmbedding:
      SpeculativeQueryEmbeddingHandle | undefined =
      isHybridNonEmptyQuery &&
      basePrepared.requiresServerSideSearchPrep &&
      normalizedRawQueryText.length > 0 &&
      typeof services.openRouter?.generateEmbedding === "function"
        ? options?.existingQueryEmbedding?.normalizedQueryText ===
          normalizedRawQueryText
          ? options.existingQueryEmbedding
          : startSpeculativeQueryEmbedding({
              semanticQueryText: normalizedRawQueryText,
              deps,
            })
        : undefined;
    const speculativeScope: PreResolvedQdrantSearchScope | undefined =
      isHybridNonEmptyQuery
        ? startSpeculativeQdrantSearchScope({
            userId,
            filters: basePrepared.searchParams.filters,
            deps,
            existingScope: options?.existingScope,
          })
        : undefined;

    if (basePrepared.requiresServerSideSearchPrep && queryText) {
      const rewritePreparationStartedAt = Date.now();
      const legacyShouldRewrite =
        isLikelyNaturalLanguageSearchQuery(queryText) ||
        countSearchQueryTerms(queryText) > 1;
      const rewriteDecision = resolveSearchRewriteDecision({
        query: queryText,
        mode: getSearchRewriteDecisionMode(),
        explicitRewrite: input.rewriteQuery,
        legacyShouldRewrite,
        contentTypes: input.contentTypes,
      });
      const shouldRewriteQuery = rewriteDecision.effectiveAction === "rewrite";
      const shouldCheckCacheBeforeSelectiveSkip =
        input.rewriteQuery == null &&
        rewriteDecision.mode === "selective" &&
        rewriteDecision.classification === "skip";
      const rewriteCache =
        input.rewriteQuery !== false &&
        !isReadOnlyDemoSearch(deps) &&
        isSearchRewriteCacheEnabled() &&
        (shouldRewriteQuery || shouldCheckCacheBeforeSelectiveSkip)
          ? yield* Effect.tryPromise({
              try: () =>
                buildSearchRewriteCacheContext({
                  deps,
                  userId,
                  queryText,
                  searchMode: basePrepared.searchMode,
                  contentTypes: input.contentTypes,
                }),
              catch: (error) => error,
            })
          : undefined;
      const billingContext =
        deps.aiBillingWorkflow.getRequestUserActionBillingContext({
          request: deps.request,
          userId,
        });
      const deferProviderRewriteOnCacheMiss =
        options?.deferUncertainRewrite === true &&
        input.rewriteQuery == null &&
        rewriteDecision.mode === "selective" &&
        rewriteDecision.classification === "uncertain";
      const canClassifyWithJev = yield* hasJevKeyEffect(deps);
      const rewritePlanning = yield* resolveSearchRewritePlanning({
        logger: services.logger,
        backendSentry: services.backendSentry,
        queryText,
        shouldRewriteQuery,
        decision: rewriteDecision,
        billingContext,
        openRouter: services.openRouter,
        cache: rewriteCache,
        deferProviderRewriteOnCacheMiss,
        classifyQuery: canClassifyWithJev
          ? (signal) =>
              deps.searchWorkflow.classifyJev({
                query: queryText,
                billingContext,
                signal,
              })
          : undefined,
      });
      const jevClassification = rewritePlanning.jevClassification;
      const normalizedRewrite =
        rewritePlanning.metadata.debug?.normalizedRewriteResult;
      const rewriteForHeuristics = isSearchRewriteResult(normalizedRewrite)
        ? normalizedRewrite
        : rewritePlanning.rewriteResult;
      const resolvedRewriteIntent = jevClassification
        ? applyRewriteIntentHeuristics(queryText, {
            ...rewriteForHeuristics,
            queryIntent: jevClassification.queryIntent,
            detectedContentTypes: jevClassification.detectedContentTypes,
            mediaIntent: jevClassification.mediaIntent,
          })
        : rewritePlanning.rewriteResult;
      namedEntityMentions =
        rewritePlanning.metadata.status === "llm_succeeded"
          ? normalizeNamedEntityQueryMentions(
              resolvedRewriteIntent.namedEntityMentions,
            )
          : undefined;
      queryDateFilter = resolvedRewriteIntent.dateFilter;
      if (
        rewriteDecision.reason === "retrieval_time_frame" &&
        !queryDateFilter
      ) {
        return yield* Effect.fail(
          new Error(
            "Could not resolve the search time frame. Please select the dates in the date filter.",
          ),
        );
      }
      const rewriteDebug = rewritePlanning.metadata.debug;
      if (jevClassification && !rewriteDebug) {
        return yield* Effect.fail(
          new Error("Search rewrite debug metadata missing"),
        );
      }
      searchRewrite =
        jevClassification && rewriteDebug
          ? {
              ...rewritePlanning.metadata,
              debug: {
                ...rewriteDebug,
                heuristicRewriteResult: resolvedRewriteIntent,
                jevClassification: {
                  model: jevClassification.model,
                  source: jevClassification.source,
                  probabilities: jevClassification.probabilities,
                },
              },
            }
          : rewritePlanning.metadata;
      rewritePreparationMs = Date.now() - rewritePreparationStartedAt;

      const deterministicPlanningStartedAt = Date.now();
      const detectedFilters = resolveDetectedSearchFilters(
        input.contentTypes,
        queryText,
        resolvedRewriteIntent,
      );
      resolvedContentTypes = detectedFilters.contentTypes;
      mediaIntent = detectedFilters.mediaIntent;
      const resolvedIntentAwareSearchText = resolveIntentAwareSearchText(
        queryText,
        resolvedRewriteIntent,
      );
      resolvedQueryText = resolvedIntentAwareSearchText.queryText;
      resolvedQueryTextMatchMode =
        resolvedIntentAwareSearchText.queryTextMatchMode;
      strictIntentApplied = resolvedIntentAwareSearchText.strictIntentApplied;
      intentConfidence = resolvedRewriteIntent.intentConfidence;
      anchorGroups = resolvedIntentAwareSearchText.anchorGroups;
      phraseGroups = resolvedIntentAwareSearchText.phraseGroups;
      compiledSearchPlan = buildCompiledSearchPlan({
        originalQueryText: queryText,
        rewriteResult: resolvedRewriteIntent,
        plannerApplied: rewritePlanning.plannerApplied,
      });
      deterministicPlanningMs = Date.now() - deterministicPlanningStartedAt;
    }

    const {
      requiresServerSideSearchPrep: _requiresServerSideSearchPrep,
      ...prepared
    } = basePrepared;

    const resolvedFilters = {
      ...prepared.searchParams.filters,
      contentTypes: resolvedContentTypes,
      mediaIntent,
      timeRange: intersectSearchDateFilter(
        prepared.searchParams.filters.timeRange,
        queryDateFilter,
      ),
    };
    yield* Effect.try({
      try: () => deps.request?.signal?.throwIfAborted(),
      catch: (error) => error,
    });
    const namedEntityIndexingEnabled =
      options?.namedEntityIndexingEnabled ??
      (namedEntityIndexingEnabledPromise
        ? yield* Effect.tryPromise({
            try: () => namedEntityIndexingEnabledPromise,
            catch: (error) => error,
          })
        : false);
    yield* Effect.try({
      try: () => deps.request?.signal?.throwIfAborted(),
      catch: (error) => error,
    });
    const entityResolution =
      queryText &&
      prepared.searchMode === "hybrid" &&
      namedEntityIndexingEnabled
        ? yield* resolveQueryNamedEntitiesEffect({
            deps,
            userId,
            queryText,
            filters: resolvedFilters,
            mentions: namedEntityMentions,
            anchorGroups,
            allowModelResolution: input.rewriteQuery !== false,
          })
        : undefined;

    if (
      entityResolution?.plan.entities.length &&
      compiledSearchPlan &&
      queryText
    ) {
      // Identity qualifiers and relationships remain part of vector relevance.
      compiledSearchPlan = {
        ...compiledSearchPlan,
        semanticQueryText: queryText,
      };
    }

    const resolvedScopeKey = speculativeScope
      ? buildQdrantSearchScopeKey(
          buildSpeculativeQdrantScopePayload({
            userId,
            filters: resolvedFilters,
            namedEntityRetrieval: entityResolution?.plan,
          }),
        )
      : undefined;
    const reusableSpeculativeScope =
      speculativeScope && speculativeScope.scopeKey === resolvedScopeKey
        ? speculativeScope
        : undefined;

    const requestPreparationMs = Date.now() - preparationStartedAt;
    options?.onPreparationTimings?.({
      preparationMs: requestPreparationMs,
      rewriteMs: searchRewrite?.debug?.timings?.rewriteMs,
      classificationMs: searchRewrite?.debug?.timings?.classificationMs,
    });

    const preparedResult: PreparedSearchRequest = {
      ...prepared,
      ...(shouldIncludeSearchTimingDebug()
        ? {
            preparationTimings: {
              basePreparationMs,
              rewritePreparationMs,
              deterministicPlanningMs,
              requestPreparationMs,
            },
          }
        : {}),
      searchParams: {
        ...prepared.searchParams,
        compiledSearchPlan,
        searchRewrite,
        peopleSearchTerms: namedEntityIndexingEnabled
          ? prepared.searchParams.peopleSearchTerms
          : [],
        namedEntityRetrieval: entityResolution?.plan,
        namedEntityResolution: entityResolution
          ? {
              version: NAMED_ENTITY_QUERY_POLICY_VERSION,
              requestedMentions: entityResolution.mentions.length,
              resolvedEntities: entityResolution.plan.entities.length,
              unresolvedMentions: entityResolution.resolutions.filter(
                (resolution) => resolution.status === "unresolved",
              ).length,
              durationMs: entityResolution.durationMs,
            }
          : undefined,
        queryText: resolvedQueryText,
        queryTextMatchMode: resolvedQueryTextMatchMode,
        strictIntentApplied,
        intentConfidence,
        anchorGroups,
        phraseGroups,
        filters: resolvedFilters,
      },
    };

    const speculativePrefetch: SpeculativeSearchPrefetch | undefined =
      speculativeQueryEmbedding || reusableSpeculativeScope
        ? {
            queryEmbedding: speculativeQueryEmbedding,
            scope: reusableSpeculativeScope,
          }
        : undefined;
    if (speculativePrefetch) {
      if (options?.speculativePrefetchSlot) {
        options.speculativePrefetchSlot.prefetch = speculativePrefetch;
      }
      rememberSpeculativePrefetch(preparedResult, speculativePrefetch);
    }

    return preparedResult;
  });
}

export function prepareSearchRequest(
  input: SearchContentInput,
  deps: FunctionHandlerDeps,
  options?: PrepareSearchRequestOptions,
): Promise<PreparedSearchRequest> {
  return runBoundaryEffect(prepareSearchRequestEffect(input, deps, options), {
    signal: deps.request?.signal,
  });
}
