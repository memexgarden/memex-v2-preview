import { Effect } from "effect";
import type {
  SearchChunkMatchContextsByResultId,
  SearchContentRawOutput,
} from "@app/common/features/cloud-functions/services/types";
import type { SearchFlowOptions } from "./prepare-search-flow";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";
import type { TrackedPromise } from "./promise-tracking";
import type { ExecutedPreparedSearchOutput } from "./execute-prepared-search";
import { getPrimaryChunkContextsByResultId } from "./search-session-pages";
import type { PreloadedChunkMatchContexts } from "./search-chunk-context-preload";
import type {
  DeferredSearchChunkContexts,
  SearchExecutionResult,
} from "./types";

type SearchPageChunkContextInput = {
  deps: FunctionHandlerDeps;
  includeChunkContext: boolean | undefined;
  executedSearch: ExecutedPreparedSearchOutput;
  chunkMatches: SearchExecutionResult["chunkMatches"];
  pagedResultIds: Set<string>;
  rerankChunkMatchContextsByResultId: SearchChunkMatchContextsByResultId;
};

/** Finds the chunk texts that the page needs and that the reranker has read. */
function preparePageChunkContexts({
  includeChunkContext,
  chunkMatches,
  pagedResultIds,
  rerankChunkMatchContextsByResultId,
}: Omit<SearchPageChunkContextInput, "deps" | "executedSearch">) {
  const pagedChunkMatches =
    includeChunkContext === true
      ? chunkMatches.filter((match) => pagedResultIds.has(match.resultId))
      : [];
  const rerankContextsForPage: SearchChunkMatchContextsByResultId =
    pagedChunkMatches.length > 0
      ? Object.fromEntries(
          Object.entries(rerankChunkMatchContextsByResultId).filter(
            ([resultId]) => pagedResultIds.has(resultId),
          ),
        )
      : {};
  const pagedChunkMatchKeys = new Set(
    pagedChunkMatches.map(
      (match) => `${match.resultId}:${match.sourceContentEntityId}`,
    ),
  );
  const mergePreloadedChunkContexts = (
    preloaded: PreloadedChunkMatchContexts | undefined,
  ) => {
    const mergedContexts: SearchChunkMatchContextsByResultId =
      Object.fromEntries(
        Object.entries(rerankContextsForPage).map(([resultId, contexts]) => [
          resultId,
          contexts ? [...contexts] : undefined,
        ]),
      );
    const changedResultIds = new Set<string>();
    const existingMatchKeys = new Set(
      Object.entries(mergedContexts).flatMap(([resultId, contexts]) =>
        (contexts ?? []).map(
          (context) => `${resultId}:${context.matchedSourceContentId}`,
        ),
      ),
    );
    if (preloaded) {
      for (const [resultId, contexts] of Object.entries(
        preloaded.contextsByResultId,
      )) {
        if (!pagedResultIds.has(resultId) || !contexts?.length) {
          continue;
        }
        const relevantContexts = contexts.filter((context) => {
          const matchKey = `${resultId}:${context.matchedSourceContentId}`;
          return (
            pagedChunkMatchKeys.has(matchKey) &&
            !existingMatchKeys.has(matchKey)
          );
        });
        if (relevantContexts.length === 0) {
          continue;
        }
        mergedContexts[resultId] = [
          ...(mergedContexts[resultId] ?? []),
          ...relevantContexts,
        ];
        changedResultIds.add(resultId);
        for (const context of relevantContexts) {
          existingMatchKeys.add(
            `${resultId}:${context.matchedSourceContentId}`,
          );
        }
      }
    }
    const missingPagedChunkMatches = pagedChunkMatches.filter((match) => {
      const matchKey = `${match.resultId}:${match.sourceContentEntityId}`;
      return (
        !existingMatchKeys.has(matchKey) &&
        !preloaded?.requestedMatchKeys.has(matchKey)
      );
    });
    return {
      mergedContexts,
      changedResultIds,
      missingPagedChunkMatches,
    };
  };

  return {
    rerankContextsForPage,
    mergePreloadedChunkContexts,
    complete:
      mergePreloadedChunkContexts(undefined).missingPagedChunkMatches.length ===
      0,
  };
}

/** Loads the chunk texts that were not ready when the page was complete. */
const loadDeferredChunkContexts = Effect.fnUntraced(
  function* ({
    deps,
    flowStartedAt,
    executedSearch,
    preloadedChunkMatchContextsTracked,
    mergePreloadedChunkContexts,
  }: {
    deps: FunctionHandlerDeps;
    flowStartedAt: number;
    executedSearch: ExecutedPreparedSearchOutput;
    preloadedChunkMatchContextsTracked:
      TrackedPromise<PreloadedChunkMatchContexts | undefined> | undefined;
    mergePreloadedChunkContexts: ReturnType<
      typeof preparePageChunkContexts
    >["mergePreloadedChunkContexts"];
  }): Effect.fn.Return<DeferredSearchChunkContexts, unknown> {
    const deferredStartedAt = Date.now();
    const resolvedPreloaded = preloadedChunkMatchContextsTracked
      ? yield* readEffect(() => preloadedChunkMatchContextsTracked.promise)
      : undefined;
    if (resolvedPreloaded?.failed) {
      if (executedSearch.retrievalDebug.timings) {
        executedSearch.retrievalDebug.timings.chunkContextMs =
          resolvedPreloaded.durationMs + (Date.now() - deferredStartedAt);
        executedSearch.retrievalDebug.timings.totalMs =
          Date.now() - flowStartedAt;
      }
      return {
        chunkContextsByResultId: {},
        chunkMatchContextsByResultId: {},
      };
    }
    const merged = mergePreloadedChunkContexts(resolvedPreloaded);
    if (merged.missingPagedChunkMatches.length > 0) {
      const loadedMissingChunkMatchContexts = yield* readEffect((signal) =>
        deps.storage.pageInteractions.getSearchChunkMatchContexts({
          signal,
          matches: merged.missingPagedChunkMatches,
          neighborRadius: 0,
        }),
      );
      for (const [resultId, contexts] of Object.entries(
        loadedMissingChunkMatchContexts,
      )) {
        if (!contexts || contexts.length === 0) {
          continue;
        }
        merged.mergedContexts[resultId] = [
          ...(merged.mergedContexts[resultId] ?? []),
          ...contexts,
        ];
        merged.changedResultIds.add(resultId);
      }
    }
    const deltaChunkMatchContextsByResultId: SearchChunkMatchContextsByResultId =
      Object.fromEntries(
        [...merged.changedResultIds].flatMap((resultId) => {
          const contexts = merged.mergedContexts[resultId];
          return contexts?.length ? [[resultId, contexts]] : [];
        }),
      );
    if (executedSearch.retrievalDebug.timings) {
      executedSearch.retrievalDebug.timings.chunkContextMs =
        (resolvedPreloaded?.durationMs ?? 0) + (Date.now() - deferredStartedAt);
      executedSearch.retrievalDebug.timings.totalMs =
        Date.now() - flowStartedAt;
    }
    return {
      chunkMatchContextsByResultId: deltaChunkMatchContextsByResultId,
      chunkContextsByResultId: getPrimaryChunkContextsByResultId(
        deltaChunkMatchContextsByResultId,
      ),
    };
  },
  (load, { deps }) =>
    load.pipe(
      Effect.catch((error) =>
        Effect.sync((): DeferredSearchChunkContexts => {
          deps.services.logger.error("Failed to load search chunk contexts", {
            error,
          });
          deps.services?.backendSentry?.captureException(error, {
            context: "search:deferred-chunk-contexts",
          });
          return {
            chunkContextsByResultId: {},
            chunkMatchContextsByResultId: {},
          };
        }),
      ),
    ),
);

/**
 * Resolves the matched chunk texts for a streaming caller. The texts that are
 * not ready go to `onDeferredChunkContexts`. This function does not wait: a
 * wait here would let the deferred texts finish before the page.
 */
export function streamSearchPageChunkContexts({
  deps,
  flowStartedAt,
  executedSearch,
  preloadedChunkMatchContextsTracked,
  onDeferredChunkContexts,
  deferredSignal,
  ...input
}: SearchPageChunkContextInput & {
  flowStartedAt: number;
  preloadedChunkMatchContextsTracked:
    TrackedPromise<PreloadedChunkMatchContexts | undefined> | undefined;
  deferredSignal?: AbortSignal;
  onDeferredChunkContexts: NonNullable<
    SearchFlowOptions["onDeferredChunkContexts"]
  >;
}) {
  const chunkContextStartedAt = Date.now();
  const { rerankContextsForPage, mergePreloadedChunkContexts, complete } =
    preparePageChunkContexts(input);
  let chunkMatchContextsByResultId = rerankContextsForPage;
  let deferredPageChunks: Promise<DeferredSearchChunkContexts> | undefined;
  if (!complete) {
    const settledPreload = preloadedChunkMatchContextsTracked?.getSettled();
    let resolvedInline = false;
    if (settledPreload?.settled === true) {
      if (settledPreload.value?.failed) {
        resolvedInline = true;
      } else if (settledPreload.value != null) {
        const merged = mergePreloadedChunkContexts(settledPreload.value);
        if (merged.missingPagedChunkMatches.length === 0) {
          chunkMatchContextsByResultId = merged.mergedContexts;
          resolvedInline = true;
        }
      }
      if (resolvedInline && executedSearch.retrievalDebug.timings) {
        executedSearch.retrievalDebug.timings.chunkContextMs =
          (settledPreload.value?.durationMs ?? 0) +
          (Date.now() - chunkContextStartedAt);
      }
    }
    if (!resolvedInline) {
      deferredPageChunks = runBoundaryEffect(
        loadDeferredChunkContexts({
          deps,
          flowStartedAt,
          executedSearch,
          preloadedChunkMatchContextsTracked,
          mergePreloadedChunkContexts,
        }),
        { signal: deferredSignal },
      ).catch((error: unknown) => {
        if (deferredSignal?.aborted && error instanceof RequestCancelledError) {
          return {
            chunkContextsByResultId: {},
            chunkMatchContextsByResultId: {},
          };
        }
        throw error;
      });
      onDeferredChunkContexts(deferredPageChunks);
    }
  }
  if (
    executedSearch.retrievalDebug.timings &&
    !deferredPageChunks &&
    executedSearch.retrievalDebug.timings.chunkContextMs == null
  ) {
    executedSearch.retrievalDebug.timings.chunkContextMs =
      Date.now() - chunkContextStartedAt;
  }
  return {
    chunkMatchContextsByResultId,
    chunkContextsByResultId: getPrimaryChunkContextsByResultId(
      chunkMatchContextsByResultId,
    ),
    deferredPageChunks,
  };
}

/** Waits for the matched chunk texts of the page. */
export const loadSearchPageChunkContexts = Effect.fnUntraced(function* ({
  deps,
  executedSearch,
  preloadedChunkMatchContexts,
  ...input
}: SearchPageChunkContextInput & {
  preloadedChunkMatchContexts: PreloadedChunkMatchContexts | undefined;
}) {
  const chunkContextStartedAt = Date.now();
  const { rerankContextsForPage, mergePreloadedChunkContexts, complete } =
    preparePageChunkContexts(input);
  let chunkMatchContextsByResultId = rerankContextsForPage;
  let chunkContextsByResultId: SearchContentRawOutput["chunkContextsByResultId"] =
    {};
  if (complete) {
    chunkContextsByResultId = getPrimaryChunkContextsByResultId(
      chunkMatchContextsByResultId,
    );
  } else if (!preloadedChunkMatchContexts?.failed) {
    const merged = mergePreloadedChunkContexts(preloadedChunkMatchContexts);
    chunkMatchContextsByResultId = merged.mergedContexts;
    const loadedMissingChunkMatchContexts =
      merged.missingPagedChunkMatches.length > 0
        ? yield* readEffect(() =>
            deps.storage.pageInteractions.getSearchChunkMatchContexts({
              matches: merged.missingPagedChunkMatches,
              neighborRadius: 0,
            }),
          ).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                deps.services.logger.error(
                  "Failed to load search chunk contexts",
                  { error },
                );
                return undefined;
              }),
            ),
          )
        : {};
    if (loadedMissingChunkMatchContexts) {
      for (const [resultId, contexts] of Object.entries(
        loadedMissingChunkMatchContexts,
      )) {
        if (!contexts || contexts.length === 0) {
          continue;
        }
        chunkMatchContextsByResultId[resultId] = [
          ...(chunkMatchContextsByResultId[resultId] ?? []),
          ...contexts,
        ];
      }
      chunkContextsByResultId = getPrimaryChunkContextsByResultId(
        chunkMatchContextsByResultId,
      );
    }
  }
  if (
    executedSearch.retrievalDebug.timings &&
    executedSearch.retrievalDebug.timings.chunkContextMs == null
  ) {
    executedSearch.retrievalDebug.timings.chunkContextMs =
      (preloadedChunkMatchContexts?.durationMs ?? 0) +
      (Date.now() - chunkContextStartedAt);
  }
  return {
    chunkMatchContextsByResultId,
    chunkContextsByResultId,
  };
});
