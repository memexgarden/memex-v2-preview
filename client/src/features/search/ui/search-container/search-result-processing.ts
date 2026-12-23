import { Cause, Effect } from "effect";
import { runSearch } from "./run-search";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchRelatedContent } from "./search-related-content";
import {
  type ContentEntity,
  type TagEntity,
  type TranscribedMediaContentEntity,
  toContentEntityReferences,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import type { SearchResultEntity } from "../../types";
import { collectNestedTargetEntities } from "../../utils/nested-target-entities";
import type {
  ReferencesByResultId,
  SearchChunkContextsByResultId,
  SearchChunkMatchContextsByResultId,
} from "@app/common/features/cloud-functions/services/types";
import type { SearchSnippet } from "./search-logic-types";
import { isRenderableSearchResultEntity } from "../../utils/search-result-entities";
import { computeSearchResultSnippets } from "../../utils/search-result-snippets";

/** What the result processing reads and changes in the SearchLogic. */
export interface SearchResultProcessingContext extends Pick<
  SearchLogicCore,
  "deps" | "getSignal" | "getState" | "setState"
> {
  readonly runtime: Pick<SearchLogicRuntime, "latestSearchId">;
  readonly related: () => Pick<
    SearchRelatedContent,
    "hydrateSearchResultRelationships"
  >;
}

/** Turns search responses into results: tags, optional data, chunk contexts and snippets. */
export function createSearchResultProcessing(
  ctx: SearchResultProcessingContext,
) {
  const hydrateMissingTagEntities = (
    entities: ContentEntity[],
    searchId: number,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const signal = ctx.getSignal();
      if (signal.aborted) {
        return;
      }

      const existingTagEntities =
        ctx.deps.globalLogic.plugins.tags.state.tagEntities ?? {};
      const missingTagIds = Array.from(
        new Set(entities.flatMap((entity) => entity.tag_ids ?? [])),
      ).filter((tagId) => existingTagEntities[tagId] == null);

      if (missingTagIds.length === 0) {
        return;
      }

      const fetchedTags = yield* Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.pageInteractions.getTagEntities({
            tag_ids: missingTagIds,
          }),
        catch: (error) => error,
      });
      if (
        signal.aborted ||
        fetchedTags.length === 0 ||
        searchId !== ctx.runtime.latestSearchId
      ) {
        return;
      }

      const nextTagEntities = {
        ...(ctx.deps.globalLogic.plugins.tags.state.tagEntities ?? {}),
      };
      for (const tag of fetchedTags) {
        nextTagEntities[tag.id] = tag;
      }

      ctx.deps.globalLogic.plugins.tags.cacheTagEntities(
        Object.values(nextTagEntities),
      );
    });

  const hydrateSearchResultOptionalData = (params: {
    results: SearchResultEntity[];
    extraEntities?: ContentEntity[];
    referencedEntities?: ContentEntity[];
    searchId: number;
  }): void => {
    const signal = ctx.getSignal();
    if (signal.aborted || params.searchId !== ctx.runtime.latestSearchId) {
      return;
    }

    const nestedTargetEntities = collectNestedTargetEntities(
      params.results,
      params.extraEntities,
      params.referencedEntities,
    );
    const hydrateTags = hydrateMissingTagEntities(
      [
        ...params.results,
        ...(params.extraEntities ?? []),
        ...(params.referencedEntities ?? []),
        ...nestedTargetEntities,
      ],
      params.searchId,
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          if (signal.aborted) {
            return;
          }
          const error = Cause.squash(cause);
          ctx.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "search-result-tag-hydration-failed",
              errorClass: "yellow",
            },
          });
          ctx.deps.services.logger.error(
            "Failed to hydrate tag entities for search results",
            { error },
          );
        }),
      ),
    );
    void runSearch(hydrateTags, signal, undefined);
    ctx.related().hydrateSearchResultRelationships({
      results: params.results,
      searchId: params.searchId,
    });
  };

  const processSearchResults = (
    results: ContentEntity[],
    query: string,
    searchId: number,
    extraEntities?: ContentEntity[],
    referencedEntities?: ContentEntity[],
    referencesByResultId?: ReferencesByResultId,
    // This method leaves referenced tags uncached. The browse stream
    // adds tags to the global cache separately.
    referencedTags?: TagEntity[],
    chunkContextsByResultId?: SearchChunkContextsByResultId,
    chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId,
  ): {
    results: SearchResultEntity[];
    snippets: Record<string, SearchSnippet[]>;
  } | null => {
    results = results.filter((result) => {
      if (!isRenderableSearchResultEntity(result)) {
        return false;
      }

      if (result.type === "transcribedMedia") {
        return (
          (result as TranscribedMediaContentEntity).metadata
            .host_content_type !== "twitter-tweet"
        );
      }
      return true;
    });

    if (searchId !== ctx.runtime.latestSearchId) {
      return null;
    }

    if (
      referencesByResultId != null &&
      Object.keys(referencesByResultId).length > 0
    ) {
      const nextReferencesByResultId = Object.fromEntries(
        Object.entries(referencesByResultId).map(
          ([contentEntityId, referenceMap]) => [
            contentEntityId,
            {
              contentEntityIds: toContentEntityReferences(
                getContentEntityReferenceIds(referenceMap?.contentEntityIds),
              ),
              tagIds: referenceMap?.tagIds ?? [],
            },
          ],
        ),
      );
      ctx.setState({
        searchResultReferencesByContentEntityId: {
          ...ctx.getState().searchResultReferencesByContentEntityId,
          ...nextReferencesByResultId,
        },
      });
    }

    const nestedTargetEntities = collectNestedTargetEntities(
      results,
      extraEntities,
    );

    const resultsWithChunkContext = results.map((result) => {
      const typedResult = result as SearchResultEntity;
      return {
        ...result,
        searchChunkContext:
          chunkContextsByResultId?.[result.id] ??
          typedResult.searchChunkContext ??
          chunkMatchContextsByResultId?.[result.id]?.[0] ??
          typedResult.searchChunkMatches?.[0],
        searchChunkMatches:
          chunkMatchContextsByResultId?.[result.id] ??
          typedResult.searchChunkMatches,
      };
    }) as SearchResultEntity[];

    ctx.deps.globalLogic.addContentEntitiesToCache(resultsWithChunkContext);
    if (extraEntities && extraEntities.length > 0) {
      ctx.deps.globalLogic.addContentEntitiesToCache(extraEntities);
    }
    if (
      referencedEntities?.length ||
      (referencesByResultId && Object.keys(referencesByResultId).length > 0)
    ) {
      const normalizedReferencesByResultId = Object.fromEntries(
        Object.entries(referencesByResultId ?? {}).map(
          ([contentEntityId, referenceMap]) => [
            contentEntityId,
            {
              contentEntityIds: toContentEntityReferences(
                getContentEntityReferenceIds(referenceMap?.contentEntityIds),
              ),
              tagIds: referenceMap?.tagIds ?? [],
            },
          ],
        ),
      );
      ctx.deps.globalLogic.addContentEntitiesAndReferencesToCache({
        entities: referencedEntities ?? [],
        referencesByContentEntityId: normalizedReferencesByResultId,
      });
    }
    if (nestedTargetEntities.length > 0) {
      ctx.deps.globalLogic.addContentEntitiesToCache(nestedTargetEntities);
    }

    const snippets: Record<string, SearchSnippet[]> = {};

    if (query) {
      for (const result of resultsWithChunkContext) {
        const resultSnippets = computeSearchResultSnippets(result, query);
        if (resultSnippets !== undefined) {
          snippets[result.id] = resultSnippets;
        }
      }
    }

    if (searchId !== ctx.runtime.latestSearchId) {
      return null;
    }

    return { results: resultsWithChunkContext, snippets };
  };

  const applyStreamedChunkContexts = (params: {
    chunkContextsByResultId?: SearchChunkContextsByResultId;
    chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId;
    query: string;
    searchId: number;
  }): string[] => {
    if (
      ctx.getSignal().aborted ||
      params.searchId !== ctx.runtime.latestSearchId
    ) {
      return [];
    }

    const hasChunkContexts =
      params.chunkContextsByResultId != null &&
      Object.keys(params.chunkContextsByResultId).length > 0;
    const hasChunkMatchContexts =
      params.chunkMatchContextsByResultId != null &&
      Object.keys(params.chunkMatchContextsByResultId).length > 0;
    if (!hasChunkContexts && !hasChunkMatchContexts) {
      return [];
    }

    const updatedResultIds: string[] = [];
    let nextSnippets: Record<string, SearchSnippet[]> | undefined;

    const nextFilteredResults = ctx.getState().filteredResults.map((result) => {
      const incomingChunkMatches =
        params.chunkMatchContextsByResultId?.[result.id];
      const incomingChunkContext =
        params.chunkContextsByResultId?.[result.id] ??
        incomingChunkMatches?.[0];
      if (incomingChunkMatches == null && incomingChunkContext == null) {
        return result;
      }

      const nextSearchChunkMatches =
        incomingChunkMatches ?? result.searchChunkMatches;
      const nextSearchChunkContext =
        incomingChunkContext ??
        result.searchChunkContext ??
        nextSearchChunkMatches?.[0];
      const updatedResult: SearchResultEntity = {
        ...result,
        searchChunkContext: nextSearchChunkContext,
        searchChunkMatches: nextSearchChunkMatches,
      };
      updatedResultIds.push(result.id);

      if (params.query) {
        const resultSnippets = computeSearchResultSnippets(
          updatedResult,
          params.query,
        );
        if (resultSnippets !== undefined) {
          nextSnippets ??= { ...ctx.getState().snippets };
          nextSnippets[result.id] = resultSnippets;
        }
      }

      return updatedResult;
    });

    if (updatedResultIds.length === 0) {
      return [];
    }

    ctx.setState({
      filteredResults: nextFilteredResults,
      ...(nextSnippets != null ? { snippets: nextSnippets } : {}),
    });

    return updatedResultIds;
  };

  return {
    hydrateMissingTagEntities,
    hydrateSearchResultOptionalData,
    processSearchResults,
    applyStreamedChunkContexts,
  };
}

export type SearchResultProcessing = ReturnType<
  typeof createSearchResultProcessing
>;
