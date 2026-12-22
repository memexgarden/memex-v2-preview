import {
  type AnnotationEntity,
  type ContentEntity,
  type ContentEntityReference,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import { getReferencedContentEntityUrl } from "~/features/core/utils/page-interactions";
import type { ReferencesByResultId } from "@app/common/features/cloud-functions/services/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { type MaybeContentEntity, toTrimmedString } from "./llm-output-fields";

function normalizeContentEntityReferences(
  references: Array<ContentEntityReference | ContentEntity["id"]> | undefined,
): ContentEntityReference[] {
  return (
    references?.map((reference) =>
      typeof reference === "string" ? { id: reference } : reference,
    ) ?? []
  );
}

export function getNonReplyReferenceIds(
  references: Array<ContentEntityReference | ContentEntity["id"]> | undefined,
): ContentEntity["id"][] {
  return normalizeContentEntityReferences(references)
    .filter((reference) => reference.type !== "reply")
    .map((reference) => reference.id);
}

export function getReplyAnnotations(params: {
  ownerId: string;
  referencesByResultId: ReferencesByResultId;
  entityById: Map<string, ContentEntity>;
}): AnnotationEntity[] {
  return normalizeContentEntityReferences(
    params.referencesByResultId[params.ownerId]?.contentEntityIds,
  )
    .filter((reference) => reference.type === "reply")
    .map((reference) => params.entityById.get(reference.id))
    .filter(
      (entity): entity is AnnotationEntity => entity?.type === "annotation",
    );
}

export function getAttachedAnnotationEntities(params: {
  ownerId: string;
  referencesByResultId: ReferencesByResultId;
  entityById: Map<string, ContentEntity>;
}): AnnotationEntity[] {
  return normalizeContentEntityReferences(
    params.referencesByResultId[params.ownerId]?.contentEntityIds,
  )
    .filter((reference) => reference.type !== "reply")
    .map((reference) => params.entityById.get(reference.id))
    .filter(
      (entity): entity is AnnotationEntity => entity?.type === "annotation",
    );
}

export function resolveEntityUrl(params: {
  entity: MaybeContentEntity;
  entityById: Map<string, ContentEntity>;
  referencesByResultId: ReferencesByResultId;
  runtimeConfig: ImageUrlRuntimeConfig;
}): string | null {
  const directUrl = toTrimmedString(params.entity.url);
  if (directUrl.length > 0) {
    return directUrl;
  }

  const metadataUrl = toTrimmedString(params.entity.metadata?.url);
  if (metadataUrl.length > 0) {
    return metadataUrl;
  }

  const computedUrl = toTrimmedString(
    getReferencedContentEntityUrl(params.entity, params.runtimeConfig, {
      getParentEntity: (id: string) => params.entityById.get(id),
      getRelatedContentIds: (id: string) =>
        getContentEntityReferenceIds(
          params.referencesByResultId[id]?.contentEntityIds,
        ),
    }),
  );
  if (computedUrl.length > 0) {
    return computedUrl;
  }

  const referenceIds = getContentEntityReferenceIds(
    params.referencesByResultId[params.entity.id]?.contentEntityIds,
  );

  for (const referenceId of referenceIds) {
    const referencedEntity = params.entityById.get(referenceId) as
      MaybeContentEntity | undefined;

    if (!referencedEntity) {
      continue;
    }

    const referencedUrl = toTrimmedString(referencedEntity.url);
    if (referencedUrl.length > 0) {
      return referencedUrl;
    }

    if (referencedEntity.type === "selector") {
      const targetId = toTrimmedString(referencedEntity.target_id);
      const targetEntity = targetId
        ? (params.entityById.get(targetId) as MaybeContentEntity | undefined)
        : undefined;
      const targetUrl = toTrimmedString(targetEntity?.url);

      if (targetUrl.length > 0) {
        return targetUrl;
      }
    }
  }

  return null;
}
