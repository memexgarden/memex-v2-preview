import {
  buildSearchMeta,
  normalizeSearchError,
} from "@app/common/features/search/utils/stream-search";
import {
  prepareSearchFlow as runPrepareSearchFlow,
  type SearchFlowOptions,
} from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { normalizeHashInput } from "./search-query-embedding-cache";
import type { SearchContentResult } from "./search-request-types";
import { stripTranscriptPayloadsFromResults } from "./search-result-entities";
import {
  applySearchRankingExperimentConfig,
  getSearchRetrievalConfiguration,
} from "./search-configuration";
import { EMPTY_SEARCH_REMAINING_USAGE_BALANCE } from "./search-usage-balance";
import { resolveNamedEntitySearchAccess } from "./named-entity-search";
import { buildSearchSessionRequestHash } from "./search-session-request-hash";
import { prepareAndExecuteSearchWithRewriteGate } from "./search-rewrite-gate";
import { executeSearchFlow } from "./execute-search-flow";
import type { SearchContentInput, SearchFlowInput } from "../logic/types";
import type { SearchFlowOutput, SharedSearchExecution } from "./types";

export { normalizeSearchError };

const prepareSearchFlow = (
  input: SearchFlowInput,
  deps: FunctionHandlerDeps,
  options: SearchFlowOptions = {},
) =>
  runPrepareSearchFlow(input, deps, options, {
    getSearchRetrievalConfiguration,
    applySearchRankingExperimentConfig,
    resolveNamedEntitySearchAccess,
    buildSearchSessionRequestHash,
  });

export async function runSearchFlow(
  input: SearchFlowInput,
  deps: FunctionHandlerDeps,
  options: SearchFlowOptions = {},
): Promise<SearchFlowOutput> {
  const { searchSessionStore } = deps.searchWorkflow;
  const context = await prepareSearchFlow(input, deps, options);
  if (context.listener.configured && !context.listener.isHealthy()) {
    context.key = undefined;
    context.searchSessionBaseInput = undefined;
    context.rerankSessionKey = undefined;
  }
  const { key, userId, requestedOffset, effectiveDeps } = context;
  // A new query makes the previous query's result-list build obsolete.
  if (key && requestedOffset === 0)
    searchSessionStore.cancelOtherListBuild(userId, key);
  const execute = async (
    options: SearchFlowOptions,
    effectiveDeps: FunctionHandlerDeps,
  ) => {
    if (context.listener.configured && !context.listener.isHealthy()) {
      return executeSearchFlow(
        {
          ...context,
          key: undefined,
          rerankSessionKey: undefined,
          searchSessionBaseInput: undefined,
        },
        options,
        effectiveDeps,
      );
    }
    const writer = key
      ? searchSessionStore.beginWrite(userId, effectiveDeps.request.signal)
      : undefined;
    try {
      return await executeSearchFlow(context, options, effectiveDeps, writer);
    } finally {
      writer?.finish();
    }
  };
  if (!key || requestedOffset !== 0) return execute(options, effectiveDeps);
  const { searchRequestId: _traceId, ...requestInput } =
    input as SearchFlowInput & { searchRequestId?: string };
  const requestKey = normalizeHashInput([
    key,
    requestInput,
    !!options.compactCards,
    !!options.onDeferredChunkContexts,
    !!options.onSearchSessionBuild,
  ]);
  const shared = await searchSessionStore.coalesce(
    userId,
    requestKey,
    deps.request.signal,
    async (signal) => {
      const effects: Omit<SharedSearchExecution, "output"> = {};
      const output = await execute(
        {
          ...options,
          onServerTimings: (timings) => {
            effects.timings = timings;
          },
          onDeferredChunkContexts:
            options.onDeferredChunkContexts &&
            ((chunks) => {
              effects.chunks = chunks;
            }),
          onSearchSessionBuild:
            options.onSearchSessionBuild &&
            ((build) => {
              let task: Promise<void> | undefined;
              effects.afterResponse = () => (task ??= build());
            }),
        },
        {
          ...effectiveDeps,
          request: new Request(deps.request.url, {
            method: deps.request.method,
            headers: deps.request.headers,
            signal,
          }),
        },
      );
      return { output, ...effects };
    },
  );
  if (shared.afterResponse)
    options.onSearchSessionBuild?.(shared.afterResponse);
  if (shared.chunks) options.onDeferredChunkContexts?.(shared.chunks);
  if (shared.timings) options.onServerTimings?.(shared.timings);
  return shared.output;
}

/**
 * Unified search that combines shared parsing + relevance prep.
 *
 * DB path:
 * - Use direct retrieval when there is no named-entity filter. The search
 *   mode and backend determine whether it uses SQL or Qdrant.
 * - With a named-entity filter, use the `pageInteractions` storage methods
 *   for lexical or hybrid search.
 * - /api/v1/functions/search uses the rich API wrapper for response shaping and optional rerank
 * - this shared path still provides the core query/filtering behavior underneath both routes
 */
export async function searchContent(
  input: SearchContentInput,
  deps: FunctionHandlerDeps,
): Promise<SearchContentResult> {
  const { userId } = deps;
  if (!userId) {
    throw new Error("User not authenticated");
  }
  try {
    const { prepared, executedSearch } =
      await prepareAndExecuteSearchWithRewriteGate({
        input,
        deps,
        executionOptions: {
          includeExtraEntities: false,
          includeNotes: input.includeNotes,
        },
      });
    const { results, extraEntities, chunkMatches } = executedSearch;
    return {
      results: stripTranscriptPayloadsFromResults(results),
      extraEntities: stripTranscriptPayloadsFromResults(extraEntities),
      chunkMatches,
      meta: buildSearchMeta({
        offset: prepared.offset,
        limit: prepared.limit,
        returnedCount: results.length,
        remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
      }),
    };
  } catch (error) {
    deps.services.logger.error("Search content error", { error });
    return {
      results: [],
      error: normalizeSearchError(error),
      meta: buildSearchMeta({
        offset: 0,
        limit: 0,
        returnedCount: 0,
        remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
      }),
    };
  }
}
