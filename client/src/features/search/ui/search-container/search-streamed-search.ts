import { Cause, Effect } from "effect";
import type {
  StreamedSearchOptions,
  StreamedSearchRequest,
} from "./search-logic-types";
import { applyStreamedResultsPage } from "./search-streamed-results-page";
import { buildStreamedSearchCompleteState } from "../../utils/streamed-search-complete-state";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchExternalAgent } from "./search-external-agent";
import type { SearchDashboardPersistence } from "./search-dashboard-persistence";
import type { SearchEventStreams } from "./search-event-streams";
import type { SearchResultProcessing } from "./search-result-processing";
import type { SearchResultMutations } from "./search-result-mutations";
import type { SearchRelatedContent } from "./search-related-content";
import type { SearchPostInitialLoads } from "./search-post-initial-loads";
import {
  SHOULD_LOG_SEARCH_DEBUG,
  logSearchDebug,
} from "../../utils/search-debug-log";
import type { SearchResultEntity } from "../../types";
import { hydrateCompactTagEntities } from "@app/common/features/core/utils/content/compact-tag";
import { createEmptySearchResultsRelatedContent } from "../../utils/enrich-search-results-related-content";
import { collectNestedTargetEntities } from "../../utils/nested-target-entities";

/** What the streamed search reads and changes in the SearchLogic. */
export interface SearchStreamedSearchContext extends Pick<
  SearchLogicCore,
  "deps" | "getSignal" | "getState" | "searchPerformance" | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    | "activeSearchStreams"
    | "hasAnnotationHydrationError"
    | "latestSearchId"
    | "libraryBrowseCursor"
    | "pendingAnnotationHydrationCount"
  >;
  readonly agent: () => Pick<SearchExternalAgent, "getPostViewSearchTimeRange">;
  readonly persist: () => Pick<
    SearchDashboardPersistence,
    "persistBootSearchParams"
  >;
  readonly streams: () => Pick<
    SearchEventStreams,
    | "closeStream"
    | "getSearchSignal"
    | "beginAnnotationHydration"
    | "getSearchEventStream"
    | "settleAnnotationHydration"
  >;
  readonly results: () => Pick<
    SearchResultProcessing,
    | "applyStreamedChunkContexts"
    | "hydrateSearchResultOptionalData"
    | "processSearchResults"
  >;
  readonly mutations: () => Pick<
    SearchResultMutations,
    "removePendingSearchEntriesForResultIds"
  >;
  readonly related: () => Pick<
    SearchRelatedContent,
    "filterRelatedContentByAllowedTypes"
  >;
  readonly postInitial: () => Pick<
    SearchPostInitialLoads,
    "markInitialSearchSettled"
  >;
}

/** Runs one streamed search request and applies its events to the results. */
export function createSearchStreamedSearch(ctx: SearchStreamedSearchContext) {
  const startStreamedSearch = (
    params: StreamedSearchRequest,
    options: StreamedSearchOptions,
  ): Effect.Effect<void, unknown> =>
    Effect.callback<void, unknown>((resume) => {
      const resolveInitialResults = () => resume(Effect.void);
      const pageSignal = ctx.getSignal();
      const signal = ctx.streams().getSearchSignal();
      if (signal.aborted || options.searchId !== ctx.runtime.latestSearchId) {
        resolveInitialResults();
        return;
      }
      if (options.mode === "replace") {
        ctx.runtime.libraryBrowseCursor = undefined;
        ctx.setState({
          searchQualityWarning: undefined,
          searchPaginationWarning: undefined,
        });
      }

      const requestParams = {
        ...params,
        ...ctx.searchPerformance.getRequestParams(options.performanceRequestId),
        // Request time bounds honor the saved/published date basis. View
        // expressions retain their separate content-created semantics.
        timeRange: params.timeRange ?? ctx.agent().getPostViewSearchTimeRange(),
        debugSearchRetrieval:
          params.debugSearchRetrieval === true || SHOULD_LOG_SEARCH_DEBUG,
      };
      if (options.persistForBoot) {
        ctx.persist().persistBootSearchParams(requestParams);
      }
      const debugRequest = {
        searchId: options.searchId,
        mode: options.mode,
        query: options.query,
        searchMode: requestParams.searchMode,
        searchDepthMode: ctx.getState().searchDepthMode,
        requestedSearchSessionId: requestParams.searchSessionId,
        activeSearchSessionId: ctx.getState().activeSearchSessionId,
        activeSearchNextOffset: ctx.getState().activeSearchNextOffset,
        offset: requestParams.offset,
        limit: requestParams.limit,
        enableRerank: requestParams.enableRerank,
        rerankWindow: requestParams.rerankWindow,
        sortBy: requestParams.sortBy,
        relevanceThreshold: requestParams.relevanceThreshold,
        debugSearchRetrieval: requestParams.debugSearchRetrieval,
      };

      logSearchDebug("request", debugRequest);

      ctx.searchPerformance.markRequestStart(options.performanceRequestId);
      const stream = ctx.streams().getSearchEventStream(requestParams);
      const iterator = stream[Symbol.asyncIterator]();

      let hasProcessedInitialResults = false;
      let browsePage: SearchResultEntity[] | undefined;
      let browseReferencesPending = false;
      let browseCompleted = false;
      const settleBrowseTags = () => {
        const pending = {
          ...ctx.getState().browsePendingTagNamesByContentEntityId,
        };
        for (const row of browsePage ?? []) {
          delete pending[row.id];
        }
        ctx.setState({ browsePendingTagNamesByContentEntityId: pending });
      };
      const settleBrowseReferences = (failed: boolean) => {
        browseReferencesPending = false;
        const referenceStates = {
          ...ctx.getState().browseReferenceStateByContentEntityId,
        };
        for (const row of browsePage ?? []) {
          if (referenceStates[row.id] !== "running") continue;
          if (failed) referenceStates[row.id] = "partial-error";
          else delete referenceStates[row.id];
        }
        ctx.setState({
          browseReferenceStateByContentEntityId: referenceStates,
        });
        ctx
          .streams()
          .settleAnnotationHydration(
            failed ? "partial-error" : "success",
            options.searchId,
          );
      };
      let latestDisplayedResultIdsForDebug: string[] = [];
      // Hydration continues after the caller receives the first page.
      const reader = new AbortController();
      const stopStream = Effect.gen(function* () {
        resolveInitialResults();
        reader.abort();
        yield* Effect.tryPromise({
          try: async () => iterator.return?.(),
          catch: (error) => error,
        });
      });
      const closeStream = () => ctx.streams().closeStream(stopStream);
      ctx.runtime.activeSearchStreams.add(stopStream);
      signal.addEventListener("abort", closeStream, { once: true });

      const consume = Effect.gen(function* () {
        while (!signal.aborted) {
          const { value: event, done } = yield* Effect.tryPromise({
            try: () => iterator.next(),
            catch: (error) => error,
          });
          if (
            pageSignal.aborted ||
            signal.aborted ||
            options.searchId !== ctx.runtime.latestSearchId
          ) {
            resolveInitialResults();
            return;
          }
          if (done || !event) {
            break;
          }

          if (event.type === "results") {
            const returnedCount =
              event.meta?.returnedCount ?? event.results.length;
            const hasMore =
              event.meta?.hasMore ?? returnedCount >= requestParams.limit;
            const processed = ctx
              .results()
              .processSearchResults(
                event.results,
                options.query,
                options.searchId,
                undefined,
                event.referencedEntities,
                event.referencesByResultId,
                event.referencedTags != null
                  ? hydrateCompactTagEntities(
                      event.referencedTags,
                      ctx.deps.globalLogic.state.user?.id,
                    )
                  : undefined,
                event.chunkContextsByResultId,
                event.chunkMatchContextsByResultId,
              );

            if (!processed || options.searchId !== ctx.runtime.latestSearchId) {
              resolveInitialResults();
              return;
            }

            ctx.runtime.libraryBrowseCursor =
              event.meta?.nextLibraryBrowseCursor;
            if (event.browseDetailsFollow) {
              processed.results = processed.results.map((row) => ({
                ...row,
                hasStreamedBrowseDetails: true,
              }));
              browsePage = processed.results;
              if (browsePage.length) {
                const pending = {
                  ...ctx.getState().browsePendingTagNamesByContentEntityId,
                };
                const referenceStates = {
                  ...ctx.getState().browseReferenceStateByContentEntityId,
                };
                for (const row of browsePage) {
                  if (row.tag_ids?.length) pending[row.id] = true;
                  if (row.type === "annotation" || row.type === "selector") {
                    referenceStates[row.id] = "running";
                  }
                }
                ctx.setState({
                  browsePendingTagNamesByContentEntityId: pending,
                  browseReferenceStateByContentEntityId: referenceStates,
                });
                ctx.streams().beginAnnotationHydration();
                browseReferencesPending = true;
              }
            }
            const page = applyStreamedResultsPage({
              deps: {
                getState: ctx.getState,
                setState: ctx.setState,
                removePendingSearchEntriesForResultIds: (resultIds) =>
                  ctx
                    .mutations()
                    .removePendingSearchEntriesForResultIds(resultIds),
              },
              mode: options.mode,
              searchId: options.searchId,
              processed,
              meta: event.meta,
              hasMore,
              isBrowsePage: Boolean(browsePage),
            });
            const displayedResultsForDebug = page.displayedResults;
            const duplicateResultIdsForDebug = page.duplicateResultIds;
            ctx.searchPerformance.markResults(
              options.performanceRequestId,
              displayedResultsForDebug,
            );

            latestDisplayedResultIdsForDebug = displayedResultsForDebug.map(
              (result) => result.id,
            );
            logSearchDebug("results", {
              request: debugRequest,
              responseMeta: event.meta,
              rawResults: event.results,
              rawResultIds: event.results.map((result) => result.id),
              processedResults: processed.results,
              processedResultIds: processed.results.map((result) => result.id),
              displayedResults: displayedResultsForDebug,
              displayedResultIds: latestDisplayedResultIdsForDebug,
              duplicateResultIdsRemoved: duplicateResultIdsForDebug,
            });

            hasProcessedInitialResults = true;
            resolveInitialResults();
            if (!event.browseDetailsFollow) {
              ctx.results().hydrateSearchResultOptionalData({
                results: processed.results,
                referencedEntities: event.referencedEntities,
                searchId: options.searchId,
              });
            }
            continue;
          }

          if (browsePage && event.type === "browse_tags") {
            ctx.deps.globalLogic.plugins.tags.cacheTagEntities(
              hydrateCompactTagEntities(
                event.tags,
                ctx.deps.globalLogic.state.user?.id,
              ),
            );
            settleBrowseTags();
            continue;
          }
          if (browsePage && event.type === "browse_references") {
            const related = ctx.related().filterRelatedContentByAllowedTypes({
              results: browsePage,
              relatedContent: {
                ...createEmptySearchResultsRelatedContent(),
                referencedEntities: event.referencedEntities,
                referencesByContentEntityId: event.referencesByResultId,
              },
            });
            const visibleIds = new Set(
              ctx.getState().filteredResults.map((row) => row.id),
            );
            ctx.deps.globalLogic.addContentEntitiesAndReferencesToCache({
              entities: [
                ...related.referencedEntities,
                ...collectNestedTargetEntities(related.referencedEntities),
              ].filter((row) => !visibleIds.has(row.id)),
              referencesByContentEntityId: related.referencesByContentEntityId,
            });
            settleBrowseReferences(false);
            continue;
          }
          if (browsePage && event.type === "browse_note_presence") {
            ctx.setState({
              searchResultNotePresenceByContentEntityId: {
                ...ctx.getState().searchResultNotePresenceByContentEntityId,
                ...event.notePresence,
              },
            });
            continue;
          }
          if (browsePage && event.type === "browse_detail_error") {
            if (event.detail === "tags") settleBrowseTags();
            if (event.detail === "references") {
              settleBrowseReferences(true);
            }
            ctx.setState({
              errorMessage: "Some card details could not be loaded.",
            });
            continue;
          }
          if (
            event.type === "chunk_contexts" &&
            options.searchId === ctx.runtime.latestSearchId
          ) {
            const updatedResultIds = ctx.results().applyStreamedChunkContexts({
              chunkContextsByResultId: event.chunkContextsByResultId,
              chunkMatchContextsByResultId: event.chunkMatchContextsByResultId,
              query: options.query,
              searchId: options.searchId,
            });
            logSearchDebug("chunk_contexts", {
              request: debugRequest,
              responseMeta: event.meta,
              updatedResultIds,
            });
            continue;
          }

          if (
            event.type === "complete" &&
            options.searchId === ctx.runtime.latestSearchId
          ) {
            browseCompleted = true;
            const nextState = buildStreamedSearchCompleteState({
              mode: options.mode,
              isBrowsePage: Boolean(browsePage),
              hasProcessedInitialResults,
              meta: event.meta,
              limit: requestParams.limit,
              pendingAnnotationHydrationCount:
                ctx.runtime.pendingAnnotationHydrationCount,
              hasAnnotationHydrationError:
                ctx.runtime.hasAnnotationHydrationError,
            });

            ctx.setState(nextState);
            ctx.searchPerformance.markComplete(
              options.performanceRequestId,
              event.meta?.serverTiming,
            );
            if (options.mode === "replace") {
              ctx.postInitial().markInitialSearchSettled();
            }
            logSearchDebug("complete", {
              request: debugRequest,
              responseMeta: event.meta,
              displayedResultIds: latestDisplayedResultIdsForDebug,
            });
          }
        }

        if (signal.aborted) {
          return;
        }
        if (
          browsePage &&
          !browseCompleted &&
          options.searchId === ctx.runtime.latestSearchId
        ) {
          return yield* Effect.fail(
            new Error("Library browse stream closed before completion"),
          );
        }
        if (!hasProcessedInitialResults) {
          if (
            options.mode === "replace" &&
            options.searchId === ctx.runtime.latestSearchId
          ) {
            ctx.setState({
              filteredResults: [],
              snippets: {},
              selectedIndex: undefined,
              canLoadMore: false,
              loadState: "success",
              errorMessage: null,
            });
          }
          ctx.searchPerformance.markResults(options.performanceRequestId, []);
          resolveInitialResults();
        } else if (
          options.mode === "replace" &&
          options.searchId === ctx.runtime.latestSearchId &&
          ctx.getState().loadState === "running"
        ) {
          ctx.setState({
            loadState: "success",
            errorMessage: null,
          });
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (
              pageSignal.aborted ||
              signal.aborted ||
              reader.signal.aborted ||
              options.searchId !== ctx.runtime.latestSearchId
            ) {
              resolveInitialResults();
              return;
            }
            const error = Cause.squash(cause);
            if (!hasProcessedInitialResults) {
              resume(Effect.failCause(cause));
              return;
            }
            if (browsePage && options.searchId === ctx.runtime.latestSearchId) {
              settleBrowseTags();
              if (browseReferencesPending) settleBrowseReferences(true);
              ctx.deps.bgModules.errorHandling.events.emitDetached({
                type: "captureError",
                error,
                options: {
                  context: "library-browse-stream-interrupted",
                  errorClass: "yellow",
                },
              });
              ctx.setState({
                errorMessage: "Some card details could not be loaded.",
              });
              return;
            }

            ctx.deps.services.logger.error(
              "Search stream failed after initial results",
              { error },
            );
            if (
              options.mode === "replace" &&
              options.searchId === ctx.runtime.latestSearchId
            ) {
              ctx.setState({
                loadState: "success",
                errorMessage: null,
              });
            }
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            signal.removeEventListener("abort", closeStream);
            closeStream();
            if (
              !signal.aborted &&
              options.searchId === ctx.runtime.latestSearchId &&
              options.mode === "replace"
            ) {
              ctx.postInitial().markInitialSearchSettled();
            }
          }),
        ),
      );
      void Effect.runPromiseExit(consume, { signal: reader.signal });
    });

  return { startStreamedSearch };
}

export type SearchStreamedSearch = ReturnType<
  typeof createSearchStreamedSearch
>;
