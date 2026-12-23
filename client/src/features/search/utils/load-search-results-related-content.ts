import type { CommonAppDependencies } from "@/features/core/live/setup/types";
import type {
  AnnotationEntity,
  ContentEntity,
  ContentEntityReference,
  ContentReferences,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import {
  mergeContentEntityReferences,
  toContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import { buildSearchResultProjection } from "@app/common/features/search/utils/stream-search";
import { hydrateCompactTagEntity } from "@app/common/features/core/utils/content/compact-tag";
import {
  createEmptySearchResultsRelatedContent,
  extractDirectReferenceContentIds,
  extractQuotedTweetContentIds,
  getCanonicalContentEntityId,
  getReferenceOwnerContentIds,
  indexContentEntitiesById,
} from "./enrich-search-results-related-content";
import type {
  SearchReferencesByContentEntityId,
  SearchResultsRelatedContent,
} from "../logic/types";

type NoteEntitiesByResultId =
  SearchResultsRelatedContent["noteEntitiesByResultId"];

type RelatedContentStorage = Pick<
  CommonAppDependencies["storage"]["pageInteractions"],
  | "loadSearchRelatedAnnotationsForResults"
  | "getReferencesForUserLibraryEntry"
  | "getReferencedContentForUserLibraryEntry"
  | "getContentEntitiesByIds"
  | "getDirectContentEntitiesByIds"
  | "getNamedEntityAssociationsForContent"
>;

export async function loadSearchResultsRelatedContent({
  storage,
  userId,
  results,
  includeNotes = false,
  includeTags = false,
  includeNamedEntities = false,
}: {
  storage: RelatedContentStorage;
  userId: string;
  results: ContentEntity[];
  includeTags?: boolean;
  includeNotes?: boolean;
  includeNamedEntities?: boolean;
}): Promise<SearchResultsRelatedContent> {
  if (results.length === 0) {
    return createEmptySearchResultsRelatedContent();
  }

  const quotedTweetContentIds = extractQuotedTweetContentIds(results);
  const resultContentIds = results.map(getCanonicalContentEntityId);
  const [relatedAnnotations, quotedTweetEntities, namedEntitiesByResultId] =
    await Promise.all([
      includeNotes
        ? storage.loadSearchRelatedAnnotationsForResults(
            { results, user_id: userId },
            { projection: buildSearchResultProjection({}) },
          )
        : Promise.resolve({
            annotationEntities: [],
            referencedEntities: [],
            referencesByContentEntityId: {},
          }),
      quotedTweetContentIds.length > 0
        ? storage.getDirectContentEntitiesByIds(quotedTweetContentIds, {
            user_id: userId,
          })
        : Promise.resolve([]),
      includeNamedEntities
        ? storage.getNamedEntityAssociationsForContent({
            user_id: userId,
            contentEntityIds: resultContentIds,
          })
        : Promise.resolve({}),
    ]);

  const extraEntities = [
    ...new Map(
      [...relatedAnnotations.referencedEntities, ...quotedTweetEntities].map(
        (entity) => [entity.id, entity],
      ),
    ).values(),
  ];

  const referencesByContentEntityId: SearchReferencesByContentEntityId = {};
  const referencedEntityMap = indexContentEntitiesById(extraEntities);
  const referencedTagMap = new Map<string, TagEntity>();
  const noteEntitiesByResultId: NoteEntitiesByResultId = {};
  const knownEntityIds = new Set(
    [
      ...results,
      ...extraEntities,
      ...relatedAnnotations.annotationEntities,
    ].flatMap((entity) => [entity.id, getCanonicalContentEntityId(entity)]),
  );

  const mergeReferences = (
    ownerIds: string[],
    payload: {
      contentEntityIds?: ContentEntityReference[];
      tagIds?: string[];
    },
  ) => {
    for (const ownerId of ownerIds) {
      const existing = referencesByContentEntityId[ownerId] ?? {
        contentEntityIds: [],
        tagIds: [],
      };

      referencesByContentEntityId[ownerId] = {
        contentEntityIds: mergeContentEntityReferences(
          existing.contentEntityIds,
          payload.contentEntityIds ?? [],
        ),
        tagIds: Array.from(
          new Set([...existing.tagIds, ...(payload.tagIds ?? [])]),
        ),
      };
    }
  };

  for (const [ownerId, references] of Object.entries(
    relatedAnnotations.referencesByContentEntityId ?? {},
  )) {
    mergeReferences([ownerId], references);
  }

  const addReferencedContentEntities = async (
    ownerIds: string[],
    contentIds: string[],
  ) => {
    if (contentIds.length === 0) {
      return;
    }

    mergeReferences(ownerIds, {
      contentEntityIds: toContentEntityReferences(contentIds),
    });

    const uncachedContentIds = contentIds.filter(
      (contentId) =>
        !knownEntityIds.has(contentId) && !referencedEntityMap.has(contentId),
    );
    if (uncachedContentIds.length === 0) {
      return;
    }

    const contentEntities = await storage.getContentEntitiesByIds(
      uncachedContentIds,
      { user_id: userId, includeSelectors: true },
    );

    for (const entity of contentEntities) {
      if (!knownEntityIds.has(entity.id)) {
        referencedEntityMap.set(entity.id, entity);
      }
    }
  };

  await Promise.all(
    results.map(async (result) => {
      if (result.type !== "chatThread") {
        return;
      }

      const directReferenceIds = extractDirectReferenceContentIds(result);
      const referenceOwnerIds = getReferenceOwnerContentIds(result);

      if (directReferenceIds.length > 0) {
        await addReferencedContentEntities(
          referenceOwnerIds,
          directReferenceIds,
        );
        return;
      }

      const directReferences =
        await storage.getReferencedContentForUserLibraryEntry(
          userId,
          result.id,
        );
      const directReferenceEntities = directReferences.contentEntities.filter(
        (entity) => entity.type !== "selector",
      );

      if (directReferenceEntities.length === 0) {
        return;
      }

      await addReferencedContentEntities(
        referenceOwnerIds,
        directReferenceEntities.map((entity) => entity.id),
      );

      for (const entity of directReferenceEntities) {
        if (!knownEntityIds.has(entity.id)) {
          referencedEntityMap.set(entity.id, entity);
        }
      }
    }),
  );

  if (includeTags || includeNotes) {
    const relatedReferences = await Promise.all(
      results.map(async (result) => ({
        result,
        references: await storage.getReferencesForUserLibraryEntry(
          userId,
          result.id,
        ),
      })),
    );

    for (const { result, references } of relatedReferences) {
      if (includeTags && references.tagEntities.length > 0) {
        mergeReferences(getReferenceOwnerContentIds(result), {
          tagIds: references.tagEntities.map((tag) => tag.id),
        });

        for (const tag of references.tagEntities) {
          const hydratedTag = hydrateCompactTagEntity(tag, userId);
          if (hydratedTag) {
            referencedTagMap.set(hydratedTag.id, hydratedTag);
          }
        }
      }

      if (!includeNotes) {
        continue;
      }

      const noteEntities = references.contentEntities.filter(
        (entity): entity is AnnotationEntity =>
          entity.type === "annotation" && entity.id !== result.id,
      );
      const noteReferenceEntities = references.contentEntities.filter(
        (entity) => entity.type !== "annotation",
      );
      if (noteEntities.length === 0) {
        continue;
      }

      noteEntitiesByResultId[result.id] = noteEntities;
      mergeReferences(getReferenceOwnerContentIds(result), {
        contentEntityIds: toContentEntityReferences(
          noteEntities.map(getCanonicalContentEntityId),
        ),
      });

      for (const note of noteEntities) {
        if (!knownEntityIds.has(note.id)) {
          referencedEntityMap.set(note.id, note);
        }
      }

      for (const entity of noteReferenceEntities) {
        if (!knownEntityIds.has(entity.id)) {
          referencedEntityMap.set(entity.id, entity);
        }
      }
    }
  }

  return {
    extraEntities,
    referencesByContentEntityId,
    annotationEntities: relatedAnnotations.annotationEntities,
    referencedEntities: [...referencedEntityMap.values()],
    referencedTags: [...referencedTagMap.values()],
    noteEntitiesByResultId,
    namedEntitiesByResultId,
  };
}
