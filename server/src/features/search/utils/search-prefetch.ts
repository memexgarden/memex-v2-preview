import { Effect } from "effect";
import type { PreparedSearchRequest } from "@app/common/features/search/utils/stream-search";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getEnv } from "../../core/utils/env";
import {
  canUseDirectQdrantUserScope,
  compileQdrantSearchScope,
} from "./qdrant-scope";
import { buildQdrantSearchScopeKey } from "./qdrant-scope-key";
import { resolveSearchRetrievalBackend } from "./retrieval-backend";
import type { CompiledSearchPlan } from "./compiled-search-plan";
import { getSearchRetrievalConfiguration } from "./search-configuration";
import {
  getDirectRpcAuthContext,
  getSearchRouting,
} from "./search-retrieval-access";
import { buildSearchFilterRpcParams } from "./search-rpc-params";
import type { SpeculativeQueryEmbeddingHandle } from "./search-query-embedding";
import type {
  QdrantContentScope,
  PreResolvedQdrantSearchScope,
} from "../logic/types";

export type SpeculativeSearchPrefetch = {
  queryEmbedding?: SpeculativeQueryEmbeddingHandle;
  scope?: PreResolvedQdrantSearchScope;
};

export type SpeculativeSearchPrefetchSlot = {
  prefetch?: SpeculativeSearchPrefetch;
};

const speculativePrefetchByPrepared = new WeakMap<
  PreparedSearchRequest,
  SpeculativeSearchPrefetch
>();

const speculativePrefetchByPlan = new WeakMap<
  CompiledSearchPlan,
  SpeculativeSearchPrefetch
>();

/** Keeps the started work for the search that later executes the request. */
export const rememberSpeculativePrefetch = (
  prepared: PreparedSearchRequest,
  prefetch: SpeculativeSearchPrefetch,
): void => {
  speculativePrefetchByPrepared.set(prepared, prefetch);
  const { compiledSearchPlan } = prepared.searchParams;
  if (compiledSearchPlan) {
    speculativePrefetchByPlan.set(compiledSearchPlan, prefetch);
  }
};

export const findSpeculativePrefetch = (
  prepared: PreparedSearchRequest,
): SpeculativeSearchPrefetch | undefined => {
  const { compiledSearchPlan } = prepared.searchParams;
  return (
    speculativePrefetchByPrepared.get(prepared) ??
    (compiledSearchPlan
      ? speculativePrefetchByPlan.get(compiledSearchPlan)
      : undefined)
  );
};

export const buildSpeculativeQdrantScopePayload = (params: {
  userId: string;
  filters: PreparedSearchRequest["searchParams"]["filters"];
  namedEntityRetrieval?: PreparedSearchRequest["searchParams"]["namedEntityRetrieval"];
}): Record<string, unknown> => ({
  p_user_id: params.userId,
  ...buildSearchFilterRpcParams(params.filters),
  p_ranking_config: {
    ...(params.filters.mediaIntent != null
      ? { mediaIntent: params.filters.mediaIntent }
      : {}),
    ...(params.filters.siteDomains?.length
      ? { siteDomains: params.filters.siteDomains }
      : {}),
    ...(params.namedEntityRetrieval?.entities.length
      ? { namedEntityRetrieval: params.namedEntityRetrieval }
      : {}),
  },
});

export const startSpeculativeQdrantSearchScope = (params: {
  userId: string;
  filters: PreparedSearchRequest["searchParams"]["filters"];
  deps: FunctionHandlerDeps;
  existingScope?: PreResolvedQdrantSearchScope;
}): PreResolvedQdrantSearchScope | undefined => {
  if (
    (params.filters.namedEntityIds?.length ?? 0) > 0 ||
    params.deps.storage?.searchQdrant == null ||
    typeof params.deps.services?.search?.executeSearchRpc !== "function" ||
    params.deps.request?.signal?.aborted ||
    getEnv("MEMEX_SERVICE_ROLE_KEY").trim().length === 0 ||
    resolveSearchRetrievalBackend(
      params.userId,
      getSearchRetrievalConfiguration(),
    ) !== "qdrant"
  ) {
    return undefined;
  }
  const scopePayload = buildSpeculativeQdrantScopePayload({
    userId: params.userId,
    filters: params.filters,
  });
  if (
    canUseDirectQdrantUserScope(scopePayload, {
      enabled: params.deps.searchWorkflow.directQdrantUserScopeEnabled,
    })
  ) {
    return undefined;
  }
  const scopeKey = buildQdrantSearchScopeKey(scopePayload);
  if (params.existingScope?.scopeKey === scopeKey) {
    return params.existingScope;
  }
  const authContext = getDirectRpcAuthContext(params.deps);
  const outcomePromise: Promise<
    { ok: true; scope: QdrantContentScope } | { ok: false; error: unknown }
  > = runBoundaryEffect(
    Effect.tryPromise({
      try: (signal) =>
        params.deps.services.search.executeSearchRpc({
          apiUrl: getSearchRouting(params.deps).restUrl,
          rpcName: "qdrant_search_content_scope_v1",
          apiKey: authContext.apiKey,
          authorizationHeader: authContext.authorizationHeader,
          payload: { p_search_params: scopePayload },
          signal,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap((scopeMetadata) =>
        Effect.try({
          try: () => compileQdrantSearchScope(scopeMetadata),
          catch: (error) => error,
        }),
      ),
    ),
    { signal: params.deps.request?.signal },
  ).then(
    (scope) => ({ ok: true as const, scope }),
    (error: unknown) => ({ ok: false as const, error }),
  );

  return {
    scopeKey,
    resolve: async () => {
      const outcome = await outcomePromise;
      if (!outcome.ok) {
        throw outcome.error;
      }
      return outcome.scope;
    },
  };
};
