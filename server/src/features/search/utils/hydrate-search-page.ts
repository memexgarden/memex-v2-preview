import {
  type ContentEntity,
  type ContentReferences,
  type TagEntity,
  mergeContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import { projectContentEntity } from "@app/common/features/core/utils/search/search-result-projection";
import type {
  SearchResultProjection,
  PreparedSearchRequest,
} from "@app/common/features/search/utils/stream-search";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";
import type {
  SearchRetrievalDebug,
  SearchIncludeNotesOption,
  SearchResultEntity,
} from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  normalizeIncludeNotesOption,
  normalizeIncludeNotesForRpc,
} from "./search-include-notes";
import {
  getContentEntityValue,
  usesCompactPageEntities,
  collectSocialTarget,
} from "./search-result-entities";
import { executeHybridSearchRpcDirect } from "./search-rpc-execution";
import type { SearchExecutionResult, SearchChunkMatch } from "./types";

/**
 * Picks a visible page from a ranked list whose ranking did not check the
 * library. The saved-only page lookup is the membership check: a candidate
 * it does not return is no longer saved, and the next candidates take its
 * slot. It looks one saved candidate past the page to tell whether more
 * follow.
 */
export async function selectSavedLibraryPage(params: {
  deps: FunctionHandlerDeps;
  userId: string;
  candidateIds: string[];
  limit: number;
  resultContentIdsByResultId: Record<string, string>;
  compact: boolean;
}): Promise<{
  resultIds: string[];
  entities: ContentEntity[];
  consumedCandidateCount: number;
  hasMoreCandidates: boolean;
}> {
  const resultIds: string[] = [];
  const entities: ContentEntity[] = [];
  let cursor = 0;
  let consumed = 0;
  let hasMoreCandidates = false;
  // Keep each lookup within the result limit of the page hydration RPC.
  const batchSize = Math.min(params.limit + 1, 1000);
  while (!hasMoreCandidates && cursor < params.candidateIds.length) {
    const batch = params.candidateIds.slice(cursor, cursor + batchSize);
    const contentIds = batch.map((resultId) => {
      const contentId = params.resultContentIdsByResultId[resultId];
      if (!contentId) {
        throw new Error(
          `Missing content ID for ranked search result ${resultId}`,
        );
      }
      return contentId;
    });
    const savedByContentId = new Map<string, ContentEntity>();
    // Requests can share this page, so no request signal ends the read.
    const saved = await runBoundaryEffect(
      params.deps.storage.search.getRankedPageEntities(
        params.userId,
        contentIds,
        params.compact,
      ),
    );
    for (const entity of saved) {
      const contentId = getContentEntityValue(entity, "contentId");
      savedByContentId.set(
        typeof contentId === "string" ? contentId : entity.id,
        entity,
      );
    }
    for (const [index, resultId] of batch.entries()) {
      const entity = savedByContentId.get(contentIds[index]);
      if (!entity) continue;
      if (resultIds.length === params.limit) {
        hasMoreCandidates = true;
        break;
      }
      resultIds.push(resultId);
      entities.push(entity);
      consumed = cursor + index + 1;
    }
    cursor += batch.length;
  }
  if (!hasMoreCandidates) consumed = cursor;
  return {
    resultIds,
    entities,
    consumedCandidateCount: consumed,
    hasMoreCandidates,
  };
}

export async function hydrateRankedSearchPage(params: {
  includeSocialBacklinks?: boolean;
  compactCards?: boolean;
  deps: FunctionHandlerDeps;
  userId: string;
  resultIds: string[];
  resultContentIdsByResultId: Record<string, string>;
  resultTypesByResultId: Record<string, PersistedContentEntityType>;
  retrievalMode: SearchRetrievalDebug["retrievalMode"];
  projection: SearchResultProjection;
  searchParams: PreparedSearchRequest["searchParams"];
  includeNotes?: SearchIncludeNotesOption;
  chunkMatches: SearchChunkMatch[];
  /** The page's saved entities, from `selectSavedLibraryPage`. */
  savedLibraryEntities?: ContentEntity[];
}): Promise<SearchExecutionResult> {
  const contentEntityIds = params.resultIds.map((resultId) => {
    const contentEntityId = params.resultContentIdsByResultId[resultId];
    if (!contentEntityId) {
      throw new Error(
        `Missing content ID for ranked search result ${resultId}`,
      );
    }
    return contentEntityId;
  });
  const resultTypes = params.resultIds.map((resultId) => {
    const resultType = params.resultTypesByResultId[resultId];
    if (!resultType) {
      throw new Error(
        `Missing content type for ranked search result ${resultId}`,
      );
    }
    return resultType;
  });
  if (params.resultIds.length === 0) {
    return {
      results: [],
      extraEntities: [],
      referencedEntities: [],
      referencedTags: [],
      referencesByContentEntityId: {},
      chunkMatches: [],
      resultScores: [],
    };
  }

  const normalizedIncludeNotes = normalizeIncludeNotesOption(
    params.includeNotes,
  );
  const wantsNotes =
    normalizedIncludeNotes.personal || normalizedIncludeNotes.social;
  const originalFilters = params.searchParams.filters;
  const hasDirectContentEntityScope =
    (originalFilters.contentEntityIds?.length ?? 0) > 0;
  const hasSourceSpecificFilters =
    (originalFilters.viewIds?.length ?? 0) > 0 ||
    originalFilters.scopeExpression != null ||
    (originalFilters.includeUserLibrary === false &&
      !hasDirectContentEntityScope);
  const visibleResultIds = new Set(params.resultIds);
  const sortReferencesById = <T extends { id: string }>(references: T[]) =>
    [...references].sort((left, right) => {
      if (left.id < right.id) {
        return -1;
      }
      if (left.id > right.id) {
        return 1;
      }
      return 0;
    });

  const libraryHydrated =
    params.savedLibraryEntities ??
    (await runBoundaryEffect(
      params.deps.storage.search.getRankedPageEntities(
        params.userId,
        contentEntityIds,
        usesCompactPageEntities(params.compactCards, params.projection),
      ),
    ));
  const hydratedByContentId = new Map<string, ContentEntity>();
  for (const result of libraryHydrated) {
    const hydratedContentId = getContentEntityValue(result, "contentId");
    hydratedByContentId.set(
      typeof hydratedContentId === "string" ? hydratedContentId : result.id,
      result,
    );
  }

  const missingContentEntityIds = [
    ...new Set(
      contentEntityIds.filter(
        (contentEntityId) => !hydratedByContentId.has(contentEntityId),
      ),
    ),
  ];
  // A membership-checked page holds saved entities only. The direct lookup
  // could return content that is readable but no longer saved.
  if (missingContentEntityIds.length > 0 && params.savedLibraryEntities) {
    throw new Error(
      "A membership-checked search page is missing a selected result",
    );
  }
  if (missingContentEntityIds.length > 0) {
    const directlyHydrated =
      await params.deps.storage.pageInteractions.getDirectContentEntitiesByIds(
        missingContentEntityIds,
        { user_id: params.userId, includeTags: true },
      );
    for (const result of directlyHydrated) {
      hydratedByContentId.set(result.id, result);
    }
  }

  const stillMissingContentIds = [
    ...new Set(
      contentEntityIds.filter(
        (contentEntityId) => !hydratedByContentId.has(contentEntityId),
      ),
    ),
  ];

  if (stillMissingContentIds.length > 0) {
    if (!hasSourceSpecificFilters) {
      throw new Error(
        "Visible search page entity hydration did not return every ranked candidate",
      );
    }

    // Use the source-scoped lookup when direct hydration misses candidates.
    // Pass noQuery: true to hydrate them without rerunning retrieval.
    const prepared: PreparedSearchRequest = {
      userId: params.userId,
      searchMode: "hybrid",
      offset: 0,
      limit: params.resultIds.length,
      projection: params.projection,
      searchParams: {
        ...params.searchParams,
        compiledSearchPlan: undefined,
        filters: {
          ...params.searchParams.filters,
          contentEntityIds,
        },
        offset: 0,
        limit: params.resultIds.length,
      },
    };
    const hydrated = await executeHybridSearchRpcDirect(prepared, params.deps, {
      includeNotes: params.includeNotes,
      noQuery: true,
    });
    const hydratedById = new Map<string, SearchResultEntity>();
    for (const result of hydrated.results) {
      hydratedById.set(result.id, result);
      const hydratedContentId = getContentEntityValue(result, "contentId");
      if (typeof hydratedContentId === "string") {
        hydratedById.set(hydratedContentId, result);
      }
    }
    const orderedResults: SearchResultEntity[] = [];
    const missingResultIds: string[] = [];
    for (let index = 0; index < params.resultIds.length; index += 1) {
      const resultId = params.resultIds[index];
      const contentId = contentEntityIds[index];
      const rpcResult =
        hydratedById.get(resultId) ?? hydratedById.get(contentId);
      if (rpcResult) {
        orderedResults.push(
          rpcResult.id === resultId
            ? rpcResult
            : ({
                ...rpcResult,
                id: resultId,
                contentId,
              } as unknown as SearchResultEntity),
        );
        continue;
      }
      const directEntity = hydratedByContentId.get(contentId);
      if (directEntity) {
        const projected = projectContentEntity(
          {
            ...directEntity,
            id: resultId,
            contentId,
          } as unknown as ContentEntity,
          params.projection,
        );
        orderedResults.push(projected as unknown as SearchResultEntity);
        continue;
      }
      missingResultIds.push(resultId);
    }
    if (missingResultIds.length > 0) {
      throw new Error(
        `Visible search page hydration missed ${missingResultIds.length} ranked candidates: ${missingResultIds.slice(0, 5).join(", ")}`,
      );
    }

    return {
      ...hydrated,
      results: orderedResults,
      extraEntities: [],
      referencedEntities: sortReferencesById(hydrated.referencedEntities),
      referencedTags: sortReferencesById(hydrated.referencedTags),
      chunkMatches: params.chunkMatches.filter((match) =>
        visibleResultIds.has(match.resultId),
      ),
    };
  }

  const orderedResults: SearchResultEntity[] = [];
  const annotationEntries: Array<{
    resultId: string;
    contentEntityId: string;
  }> = [];
  const nonAnnotationEntries: Array<{
    resultId: string;
    contentEntityId: string;
  }> = [];
  const resultTagIdSet = new Set<string>();
  const socialTargets = new Map<string, string>();

  for (let index = 0; index < params.resultIds.length; index += 1) {
    const resultId = params.resultIds[index];
    const contentId = contentEntityIds[index];
    const resultType = resultTypes[index];
    const rawEntity = hydratedByContentId.get(contentId);
    if (!rawEntity) {
      throw new Error(
        "Visible search page entity hydration did not return every ranked candidate",
      );
    }

    if (Array.isArray(rawEntity.tag_ids)) {
      for (const tagId of rawEntity.tag_ids) {
        if (typeof tagId === "string" && tagId.length > 0) {
          resultTagIdSet.add(tagId);
        }
      }
    }

    if (resultType === "annotation" || rawEntity.type === "annotation") {
      annotationEntries.push({
        resultId,
        contentEntityId: contentId,
      });
    } else {
      nonAnnotationEntries.push({
        resultId,
        contentEntityId: contentId,
      });
    }

    const projectedEntity = projectContentEntity(
      {
        ...collectSocialTarget(rawEntity, socialTargets, contentId, resultId),
        id: resultId,
        contentId,
      } as unknown as ContentEntity,
      params.projection,
    );
    orderedResults.push(projectedEntity as unknown as SearchResultEntity);
  }

  const resultTagIds = [...resultTagIdSet];
  const [annotationReferences, noteReferences, referencedTags, backlinks] =
    await Promise.all([
      annotationEntries.length > 0
        ? params.deps.storage.pageInteractions.loadDirectSearchAnnotationReferences(
            {
              annotations: annotationEntries,
              user_id: params.userId,
              projection: params.projection,
            },
          )
        : Promise.resolve({
            referencedEntities: [] as ContentEntity[],
            referencesByContentEntityId: {} as NonNullable<
              ContentReferences["referencesByContentEntityId"]
            >,
          }),
      wantsNotes && nonAnnotationEntries.length > 0
        ? params.deps.storage.pageInteractions.loadDirectSearchResultNoteReferences(
            {
              results: nonAnnotationEntries,
              user_id: params.userId,
              includeNotes: normalizeIncludeNotesForRpc(params.includeNotes),
              projection: params.projection,
            },
          )
        : Promise.resolve({
            referencedEntities: [] as ContentEntity[],
            referencesByContentEntityId: {} as NonNullable<
              ContentReferences["referencesByContentEntityId"]
            >,
          }),
      resultTagIds.length > 0
        ? params.deps.storage.pageInteractions.getTagEntities(resultTagIds, {
            user_id: params.userId,
          })
        : Promise.resolve([] as TagEntity[]),
      params.includeSocialBacklinks && socialTargets.size
        ? params.deps.storage.search.getSocialBacklinks(
            params.userId,
            socialTargets,
            params.projection,
          )
        : undefined,
    ]);

  const referencedEntitiesById = new Map<string, ContentEntity>();
  for (const entity of backlinks?.referencedEntities ?? []) {
    referencedEntitiesById.set(entity.id, entity);
  }
  for (const entity of annotationReferences.referencedEntities) {
    referencedEntitiesById.set(entity.id, entity);
  }
  for (const entity of noteReferences.referencedEntities) {
    referencedEntitiesById.set(entity.id, entity);
  }

  const referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  > = {};
  for (const source of [
    annotationReferences.referencesByContentEntityId,
    noteReferences.referencesByContentEntityId,
    backlinks?.referencesByContentEntityId ?? {},
  ]) {
    for (const [resultId, refs] of Object.entries(source)) {
      const existing = referencesByContentEntityId[resultId];
      if (!existing) {
        referencesByContentEntityId[resultId] = {
          contentEntityIds: mergeContentEntityReferences(
            undefined,
            refs.contentEntityIds,
          ),
          tagIds: [...refs.tagIds],
        };
        continue;
      }
      referencesByContentEntityId[resultId] = {
        contentEntityIds: mergeContentEntityReferences(
          existing.contentEntityIds,
          refs.contentEntityIds,
        ),
        tagIds: [...new Set([...existing.tagIds, ...refs.tagIds])],
      };
    }
  }

  return {
    results: orderedResults,
    extraEntities: [],
    referencedEntities: sortReferencesById([
      ...referencedEntitiesById.values(),
    ]),
    referencedTags: sortReferencesById(referencedTags),
    referencesByContentEntityId,
    chunkMatches: params.chunkMatches.filter((match) =>
      visibleResultIds.has(match.resultId),
    ),
    resultScores: [],
  };
}
