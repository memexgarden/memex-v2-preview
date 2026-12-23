import { extractMemexReferenceIdsFromJSONContent } from "@app/common/features/core/utils/content/reference-content-ids";
import {
  type ContentEntity,
  type SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { getCanonicalContentEntityId } from "@/features/core/utils/content-entity-cache";
import {
  getSelectorTargetEntity,
  resolveContentEntityByAnyId,
} from "./reference-navigation";

export function getContentEntityIdentityIds(
  entity: ContentEntity | null | undefined,
  fallbackId?: string | null,
): Set<string> {
  return new Set(
    [
      fallbackId,
      entity?.id,
      getCanonicalContentEntityId(entity),
      (
        entity as
          | {
              content_id?: unknown;
            }
          | null
          | undefined
      )?.content_id,
    ].filter(
      (id): id is string => typeof id === "string" && id.trim().length > 0,
    ),
  );
}
export function doIdentitySetsOverlap(
  left: Set<string>,
  right: Set<string>,
): boolean {
  for (const id of left) {
    if (right.has(id)) {
      return true;
    }
  }
  return false;
}
export function getSelectorTargetIdentityIds(params: {
  contentEntities: Record<string, ContentEntity>;
  selector: SelectorEntity;
}): Set<string> {
  const targetEntity = getSelectorTargetEntity(params);
  return getContentEntityIdentityIds(targetEntity, params.selector.target_id);
}
export function getSelectorTargetIdentityKey(params: {
  contentEntities: Record<string, ContentEntity>;
  selector: SelectorEntity;
}): string | null {
  const targetEntity = getSelectorTargetEntity(params);
  return (
    getCanonicalContentEntityId(targetEntity) ??
    targetEntity?.id ??
    params.selector.target_id ??
    null
  );
}
function getReferencedSelectorTargetIdentityKeys(params: {
  annotationContent?: unknown;
  contentEntities: Record<string, ContentEntity>;
}): Set<string> {
  const targetKeys = new Set<string>();
  for (const referenceId of extractMemexReferenceIdsFromJSONContent(
    params.annotationContent,
  )) {
    const referencedEntity = resolveContentEntityByAnyId<SelectorEntity>(
      params.contentEntities,
      referenceId,
    );
    if (referencedEntity?.type !== "selector") {
      continue;
    }
    const targetKey = getSelectorTargetIdentityKey({
      contentEntities: params.contentEntities,
      selector: referencedEntity,
    });
    if (targetKey) {
      targetKeys.add(targetKey);
    }
  }
  return targetKeys;
}
function isReferenceToCurrentContentEntity(params: {
  contentEntities: Record<string, ContentEntity>;
  currentContentEntityId?: ContentEntity["id"] | null;
  referenceContentId?: ContentEntity["id"] | null;
}): boolean {
  const referenceContentId = params.referenceContentId?.trim();
  const currentContentEntityId = params.currentContentEntityId?.trim();
  if (!referenceContentId || !currentContentEntityId) {
    return false;
  }
  const currentEntity = resolveContentEntityByAnyId(
    params.contentEntities,
    currentContentEntityId,
  );
  const referencedEntity = resolveContentEntityByAnyId(
    params.contentEntities,
    referenceContentId,
  );
  const currentIds = new Set(
    [currentContentEntityId, getCanonicalContentEntityId(currentEntity)].filter(
      (id): id is string => Boolean(id),
    ),
  );
  const referencedIds = [
    referenceContentId,
    getCanonicalContentEntityId(referencedEntity),
  ].filter((id): id is string => Boolean(id));
  return referencedIds.some((id) => currentIds.has(id));
}
export function shouldHideCurrentContentReferenceBlock(params: {
  isBlock: boolean;
  contentEntities: Record<string, ContentEntity>;
  currentContentEntityId?: ContentEntity["id"] | null;
  referenceContentId?: ContentEntity["id"] | null;
}): boolean {
  return (
    params.isBlock &&
    isReferenceToCurrentContentEntity({
      contentEntities: params.contentEntities,
      currentContentEntityId: params.currentContentEntityId,
      referenceContentId: params.referenceContentId,
    })
  );
}
export function shouldShowTextSelectorReferenceTitle(params: {
  contentEntities: Record<string, ContentEntity>;
  currentContentEntityId?: ContentEntity["id"] | null;
  selectorContentId?: ContentEntity["id"] | null;
  annotationContent?: unknown;
}): boolean {
  const selectorContentId = params.selectorContentId?.trim();
  const currentContentEntityId = params.currentContentEntityId?.trim();
  if (!selectorContentId || !currentContentEntityId) {
    return true;
  }
  const selector = resolveContentEntityByAnyId<SelectorEntity>(
    params.contentEntities,
    selectorContentId,
  );
  if (selector?.type !== "selector") {
    return true;
  }
  const currentContentEntity = resolveContentEntityByAnyId(
    params.contentEntities,
    currentContentEntityId,
  );
  const selectorTargetIds = getSelectorTargetIdentityIds({
    contentEntities: params.contentEntities,
    selector,
  });
  const currentContentIds = getContentEntityIdentityIds(
    currentContentEntity,
    currentContentEntityId,
  );
  const selectorTargetsCurrentContent = doIdentitySetsOverlap(
    selectorTargetIds,
    currentContentIds,
  );
  const selectorTargetCount = getReferencedSelectorTargetIdentityKeys({
    annotationContent: params.annotationContent,
    contentEntities: params.contentEntities,
  }).size;
  return !selectorTargetsCurrentContent || selectorTargetCount > 1;
}
