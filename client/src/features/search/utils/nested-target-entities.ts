import type { ContentEntity } from "@app/common/features/page-interactions/types";

export function isContentEntity(value: unknown): value is ContentEntity {
  return (
    value != null &&
    typeof value === "object" &&
    typeof (value as { id?: unknown }).id === "string" &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

export function getNestedTargetEntities(
  entity: ContentEntity,
): ContentEntity[] {
  const entityWithTargets = entity as ContentEntity & {
    target_entity?: unknown;
    targetEntity?: unknown;
    target_content?: unknown;
    targetContent?: unknown;
  };
  const targetCandidates = [
    entityWithTargets.target_entity,
    entityWithTargets.targetEntity,
    entityWithTargets.target_content,
    entityWithTargets.targetContent,
  ];

  return targetCandidates.filter(isContentEntity);
}

export function collectNestedTargetEntities(
  ...entityCollections: Array<ContentEntity[] | undefined>
): ContentEntity[] {
  const targetEntitiesById: Record<string, ContentEntity> = {};

  for (const entities of entityCollections) {
    if (!entities?.length) {
      continue;
    }

    for (const entity of entities) {
      for (const targetEntity of getNestedTargetEntities(entity)) {
        targetEntitiesById[targetEntity.id] = targetEntity;
      }
    }
  }

  return Object.values(targetEntitiesById);
}
