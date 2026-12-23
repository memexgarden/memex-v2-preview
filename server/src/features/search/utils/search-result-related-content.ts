import {
  type AnnotationEntity,
  type ContentEntity,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import { compileAnnotationWithReferences } from "@app/common/features/core/utils/content/compile-annotation-with-references";
import type {
  ReferencesByResultId,
  SearchResultAnnotation,
  SearchResultEntity,
  SearchResultReferencedEntity,
} from "@app/common/features/cloud-functions/services/types";
import { CONTENT_ENTITY_METADATA_EXCLUDED_FIELDS } from "./search-content-api-helpers";
import {
  getAttachedAnnotationEntities,
  getNonReplyReferenceIds,
} from "./search-result-references";

const compileInlineAnnotationText = (
  annotation: AnnotationEntity,
  resolvedReferences: ContentEntity[],
): string => {
  if (annotation.content && typeof annotation.content === "object") {
    const compiled = compileAnnotationWithReferences({
      annotationContent: annotation.content,
      referenceIds: resolvedReferences.map((entity) => entity.id),
      contentEntitiesCache: Object.fromEntries(
        resolvedReferences.map((entity) => [entity.id, entity]),
      ),
    }).trim();

    if (compiled.length > 0) {
      return compiled;
    }
  }

  return annotation.text;
};

const buildNestedRawReferences = (params: {
  ownerId: string;
  referencesByResultId: ReferencesByResultId;
  entityById: Map<string, ContentEntity>;
  remainingAnnotationDepth: number;
}): SearchResultReferencedEntity[] => {
  const referenceIds = getContentEntityReferenceIds(
    params.referencesByResultId[params.ownerId]?.contentEntityIds,
  );

  return referenceIds
    .map((referenceId) => params.entityById.get(referenceId))
    .filter((entity): entity is ContentEntity => entity != null)
    .map((entity) => {
      const hydratedEntity = attachEntityMetadata(entity);
      if (
        entity.type !== "annotation" ||
        params.remainingAnnotationDepth <= 0
      ) {
        return hydratedEntity;
      }

      const nestedReferences = buildNestedRawReferences({
        ownerId: entity.id,
        referencesByResultId: params.referencesByResultId,
        entityById: params.entityById,
        remainingAnnotationDepth: params.remainingAnnotationDepth - 1,
      });

      return nestedReferences.length > 0
        ? {
            ...hydratedEntity,
            references: nestedReferences,
          }
        : hydratedEntity;
    });
};

export function attachEntityMetadata<T extends ContentEntity>(
  entity: T,
): T & { metadata: Record<string, unknown> } {
  const metadata: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(
    entity as unknown as Record<string, unknown>,
  )) {
    if (CONTENT_ENTITY_METADATA_EXCLUDED_FIELDS.has(key)) {
      continue;
    }

    metadata[key] = value;
  }

  return {
    ...entity,
    metadata,
  };
}

/**
 * Adds the content that a result refers to: the references of a note, the
 * posts that link to other content, and the notes when the caller wants them.
 */
export function attachRelatedContent(params: {
  /** The full result, which decides what is related. */
  result: ContentEntity;
  /** The fields of the result that the response has. */
  projectedResult: SearchResultEntity;
  referencesByResultId: ReferencesByResultId;
  entityById: Map<string, ContentEntity>;
  shouldIncludeNotes: boolean;
}): SearchResultEntity {
  const {
    result,
    projectedResult,
    referencesByResultId,
    entityById,
    shouldIncludeNotes,
  } = params;
  if (result.type === "annotation") {
    const references = buildNestedRawReferences({
      ownerId: result.id,
      referencesByResultId,
      entityById,
      remainingAnnotationDepth: 1,
    });

    if (references.length > 0) {
      projectedResult.references = references;
    }
  }

  if (result.type !== "annotation") {
    const posts = getContentEntityReferenceIds(
      referencesByResultId[result.id]?.contentEntityIds,
    ).flatMap((id) => {
      const post = entityById.get(id);
      return post?.type === "twitter" || post?.type === "linkedin"
        ? [attachEntityMetadata(post)]
        : [];
    });
    if (posts.length) projectedResult.references = posts;
  }

  if (!shouldIncludeNotes) {
    return projectedResult;
  }

  const annotations = getAttachedAnnotationEntities({
    ownerId: result.id,
    referencesByResultId,
    entityById,
  }).map((note): SearchResultAnnotation => {
    const resolvedReferences =
      getNonReplyReferenceIds(referencesByResultId[note.id]?.contentEntityIds)
        .map((contentEntityId) => entityById.get(contentEntityId))
        .filter((entity): entity is ContentEntity => entity != null) ?? [];
    const nestedReferences = buildNestedRawReferences({
      ownerId: note.id,
      referencesByResultId,
      entityById,
      remainingAnnotationDepth: 1,
    });
    const hydratedNote =
      (entityById.get(note.id) as AnnotationEntity | undefined) ?? note;

    return {
      ...attachEntityMetadata(hydratedNote),
      text: compileInlineAnnotationText(note, resolvedReferences),
      resolvedReferences: resolvedReferences.map(attachEntityMetadata),
      ...(nestedReferences.length > 0
        ? {
            references: nestedReferences,
          }
        : {}),
    };
  });

  return {
    ...projectedResult,
    annotations,
  };
}
