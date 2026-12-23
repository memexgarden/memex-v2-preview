import { Cause, Effect } from "effect";
import { runSearch } from "./run-search";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import {
  type ContentEntity,
  type ContentType,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import type { SearchEventStreams } from "./search-event-streams";
import type { SearchResultEntity } from "../../types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { collectNestedTargetEntities } from "../../utils/nested-target-entities";
import type { SearchLogicDependencies } from "./search-logic-types";
import { isPersistedContentEntity } from "../../utils/search-result-entities";

/** What the related content hydration reads and changes in the SearchLogic. */
export interface SearchRelatedContentContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getSignal" | "getState" | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    "hasAnnotationHydrationError" | "latestSearchId"
  >;
  readonly hydrateMissingTagEntities: (
    entities: ContentEntity[],
    searchId: number,
  ) => Effect.Effect<void, unknown>;
  readonly streams: () => Pick<
    SearchEventStreams,
    "getSearchSignal" | "beginAnnotationHydration" | "settleAnnotationHydration"
  >;
}

/** Adds the referenced, related and annotation entities of a search to the cache and the results. */
export function createSearchRelatedContent(ctx: SearchRelatedContentContext) {
  const catchCurrentFailure = (
    work: Effect.Effect<void, unknown>,
    searchId: number,
    report: (error: unknown) => void,
  ): Effect.Effect<void> => {
    const signal = ctx.streams().getSearchSignal();
    return work.pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          if (signal.aborted || searchId !== ctx.runtime.latestSearchId) return;
          report(Cause.squash(cause));
        }),
      ),
    );
  };

  const processSearchReferencePayload = (params: {
    resultEntities: SearchResultEntity[];
    annotationEntities: ContentEntity[];
    extraEntities: ContentEntity[];
    referencedEntities: ContentEntity[];
    referencesByContentEntityId: ExtUIContextType["globalState"]["referencesByContentEntityId"];
    searchId: number;
  }): Effect.Effect<void> =>
    Effect.gen(function* () {
      const signal = ctx.streams().getSearchSignal();
      if (signal.aborted || params.searchId !== ctx.runtime.latestSearchId) {
        return;
      }

      const relatedEntities = [
        ...params.extraEntities,
        ...params.referencedEntities,
      ];
      const patchedResultsById = new Map(
        relatedEntities.map((entity) => [entity.id, entity]),
      );
      const patchedFilteredResults = ctx
        .getState()
        .filteredResults.map((result) => {
          const patchedEntity = patchedResultsById.get(result.id);
          if (!patchedEntity) {
            return result;
          }
          const typedPatchedEntity = patchedEntity as SearchResultEntity;
          return {
            ...patchedEntity,
            ...(result.searchChunkContext != null &&
            typedPatchedEntity.searchChunkContext == null
              ? { searchChunkContext: result.searchChunkContext }
              : {}),
            ...(result.searchChunkMatches != null &&
            typedPatchedEntity.searchChunkMatches == null
              ? { searchChunkMatches: result.searchChunkMatches }
              : {}),
          };
        });
      const hasPatchedVisibleResults = patchedFilteredResults.some(
        (result, index) => result !== ctx.getState().filteredResults[index],
      );

      if (hasPatchedVisibleResults) {
        ctx.setState({
          filteredResults: patchedFilteredResults,
        });
      }

      const nestedTargetEntities = collectNestedTargetEntities(
        [],
        relatedEntities,
      );
      const visibleEntityIds = new Set(
        [...params.resultEntities, ...params.annotationEntities].map(
          (entity) => entity.id,
        ),
      );
      const entities = [...relatedEntities, ...nestedTargetEntities].filter(
        (entity) => !visibleEntityIds.has(entity.id),
      );

      if (
        entities.length > 0 ||
        Object.keys(params.referencesByContentEntityId).length > 0
      ) {
        ctx.deps.globalLogic.addContentEntitiesAndReferencesToCache({
          entities,
          referencesByContentEntityId: params.referencesByContentEntityId,
        });
      }

      yield* catchCurrentFailure(
        ctx.hydrateMissingTagEntities(entities, params.searchId),
        params.searchId,
        (error) =>
          ctx.deps.services.logger.error(
            "Failed to hydrate tag entities for streamed annotation context",
            { error },
          ),
      );
    });

  const processSearchRelatedAnnotations = (params: {
    annotationEntities: ContentEntity[];
    searchId: number;
  }): Effect.Effect<void> =>
    Effect.gen(function* () {
      const signal = ctx.streams().getSearchSignal();
      if (signal.aborted || params.searchId !== ctx.runtime.latestSearchId) {
        return;
      }

      if (params.annotationEntities.length === 0) {
        return;
      }

      ctx.deps.globalLogic.addContentEntitiesToCache(params.annotationEntities);

      yield* catchCurrentFailure(
        ctx.hydrateMissingTagEntities(
          params.annotationEntities,
          params.searchId,
        ),
        params.searchId,
        (error) =>
          ctx.deps.services.logger.error(
            "Failed to hydrate tag entities for search annotations",
            { error },
          ),
      );
    });

  const hydrateSearchResultRelatedContent = (params: {
    results: SearchResultEntity[];
    searchId: number;
  }): Effect.Effect<void> =>
    Effect.gen(function* () {
      const pageSignal = ctx.getSignal();
      const signal = ctx.streams().getSearchSignal();
      if (signal.aborted || params.searchId !== ctx.runtime.latestSearchId)
        return;
      if (params.results.length === 0) {
        if (params.searchId === ctx.runtime.latestSearchId) {
          ctx.setState({
            annotationHydrationState: ctx.runtime.hasAnnotationHydrationError
              ? "partial-error"
              : "success",
          });
        }
        return;
      }

      ctx.streams().beginAnnotationHydration();

      yield* Effect.gen(function* () {
        const [relatedContent, notePresence] = yield* Effect.all(
          [
            Effect.tryPromise({
              try: () =>
                ctx.deps.bgModules.search.enrichSearchResultsRelatedContent(
                  { results: params.results },
                  { signal },
                ),
              catch: (error) => error,
            }),
            Effect.tryPromise({
              try: () =>
                ctx.deps.bgModules.search.loadSearchResultNotePresence(
                  { results: params.results },
                  { signal },
                ),
              catch: (error) => error,
            }),
          ],
          { concurrency: "unbounded" },
        );
        if (signal.aborted || params.searchId !== ctx.runtime.latestSearchId) {
          return;
        }
        const filteredRelatedContent = filterRelatedContentByAllowedTypes({
          results: params.results,
          relatedContent,
        });

        yield* processSearchRelatedAnnotations({
          annotationEntities: filteredRelatedContent.annotationEntities,
          searchId: params.searchId,
        });
        yield* processSearchReferencePayload({
          resultEntities: params.results,
          annotationEntities: filteredRelatedContent.annotationEntities,
          extraEntities: filteredRelatedContent.extraEntities,
          referencedEntities: filteredRelatedContent.referencedEntities,
          referencesByContentEntityId:
            filteredRelatedContent.referencesByContentEntityId,
          searchId: params.searchId,
        });
        if (signal.aborted || params.searchId !== ctx.runtime.latestSearchId) {
          return;
        }

        ctx.setState({
          searchResultNotePresenceByContentEntityId: {
            ...ctx.getState().searchResultNotePresenceByContentEntityId,
            ...notePresence,
          },
        });
        ctx.streams().settleAnnotationHydration("success", params.searchId);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (
              pageSignal.aborted ||
              signal.aborted ||
              params.searchId !== ctx.runtime.latestSearchId
            )
              return;
            ctx.deps.services.logger.error(
              "Failed to hydrate search result related content",
              { error: Cause.squash(cause) },
            );
            ctx
              .streams()
              .settleAnnotationHydration("partial-error", params.searchId);
          }),
        ),
      );
    });

  const filterRelatedContentByAllowedTypes = (params: {
    results: SearchResultEntity[];
    relatedContent: Awaited<
      ReturnType<
        SearchLogicDependencies["bgModules"]["search"]["enrichSearchResultsRelatedContent"]
      >
    >;
  }): Awaited<
    ReturnType<
      SearchLogicDependencies["bgModules"]["search"]["enrichSearchResultsRelatedContent"]
    >
  > => {
    const allowedTypes = ctx.getInputs().relatedContentTypes;
    if (!allowedTypes || allowedTypes.length === 0) {
      return params.relatedContent;
    }

    const allowedTypeSet = new Set<ContentType>(allowedTypes);
    const annotationIds = new Set(
      [...params.results, ...params.relatedContent.annotationEntities]
        .filter((entity) => entity.type === "annotation")
        .map((annotation) => annotation.id),
    );
    const annotationReferenceIds = new Set<string>();
    for (const [contentEntityId, references] of Object.entries(
      params.relatedContent.referencesByContentEntityId,
    )) {
      if (!annotationIds.has(contentEntityId)) {
        continue;
      }
      for (const referenceId of getContentEntityReferenceIds(
        references.contentEntityIds,
      )) {
        annotationReferenceIds.add(referenceId);
      }
    }
    const knownRelatedEntities = new Map<string, ContentEntity>();
    for (const entity of [
      ...params.results,
      ...params.relatedContent.annotationEntities,
      ...params.relatedContent.extraEntities,
      ...params.relatedContent.referencedEntities,
      ...Object.values(ctx.deps.globalLogic.state.contentEntities).filter(
        isPersistedContentEntity,
      ),
    ]) {
      knownRelatedEntities.set(entity.id, entity);
    }

    const isAllowedRelatedId = (id: string): boolean => {
      const entity = knownRelatedEntities.get(id);
      return (
        entity != null &&
        (allowedTypeSet.has(entity.type) ||
          (entity.type === "selector" && annotationReferenceIds.has(entity.id)))
      );
    };
    const filterEntities = (entities: ContentEntity[]): ContentEntity[] =>
      entities.filter(
        (entity) =>
          allowedTypeSet.has(entity.type) ||
          (entity.type === "selector" && annotationReferenceIds.has(entity.id)),
      );
    const referencesByContentEntityId: typeof params.relatedContent.referencesByContentEntityId =
      {};
    for (const [contentEntityId, references] of Object.entries(
      params.relatedContent.referencesByContentEntityId,
    )) {
      const contentEntityIds = references.contentEntityIds.filter((reference) =>
        isAllowedRelatedId(reference.id),
      );
      if (contentEntityIds.length === 0 && references.tagIds.length === 0) {
        continue;
      }
      referencesByContentEntityId[contentEntityId] = {
        ...references,
        contentEntityIds,
      };
    }

    return {
      ...params.relatedContent,
      extraEntities: filterEntities(params.relatedContent.extraEntities),
      referencedEntities: filterEntities(
        params.relatedContent.referencedEntities,
      ),
      annotationEntities: filterEntities(
        params.relatedContent.annotationEntities,
      ),
      referencesByContentEntityId,
    };
  };

  const hydrateSearchResultRelationships = (params: {
    results: SearchResultEntity[];
    searchId: number;
  }): void => {
    void runSearch(
      hydrateSearchResultRelatedContent(params),
      ctx.streams().getSearchSignal(),
      undefined,
    );
  };

  return {
    filterRelatedContentByAllowedTypes,
    hydrateSearchResultRelationships,
  };
}

export type SearchRelatedContent = ReturnType<
  typeof createSearchRelatedContent
>;
