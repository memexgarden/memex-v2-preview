import type {
  ContentReferenceSharedNoteSource,
  ContentReferences,
} from "@app/common/features/page-interactions/types";

export function mergeContentReferences(
  referencesList: ContentReferences[],
): ContentReferences {
  const contentEntitiesById = new Map<
    string,
    ContentReferences["contentEntities"][number]
  >();
  const tagEntitiesById = new Map<
    string,
    ContentReferences["tagEntities"][number]
  >();
  const sharedNoteSourcesById = new Map<
    string,
    NonNullable<ContentReferences["sharedNoteSources"]>[number]
  >();
  const rootReferenceIds = new Set<string>();
  const relationshipCountsByContentEntityId: NonNullable<
    ContentReferences["relationshipCountsByContentEntityId"]
  > = {};
  const referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  > = {};

  for (const references of referencesList) {
    for (const entity of references.contentEntities) {
      contentEntitiesById.set(entity.id, entity);
    }
    for (const tag of references.tagEntities) {
      tagEntitiesById.set(tag.id, tag);
    }
    for (const source of references.sharedNoteSources ?? []) {
      sharedNoteSourcesById.set(source.sharedResourceId, source);
    }
    for (const rootReferenceId of references.rootReferenceIds ?? []) {
      rootReferenceIds.add(rootReferenceId);
    }
    Object.assign(
      relationshipCountsByContentEntityId,
      references.relationshipCountsByContentEntityId,
    );
    for (const [contentEntityId, contentReferences] of Object.entries(
      references.referencesByContentEntityId ?? {},
    )) {
      referencesByContentEntityId[contentEntityId] = contentReferences;
    }
  }

  return {
    contentEntities: [...contentEntitiesById.values()],
    tagEntities: [...tagEntitiesById.values()],
    ...(sharedNoteSourcesById.size > 0
      ? { sharedNoteSources: [...sharedNoteSourcesById.values()] }
      : {}),
    ...(rootReferenceIds.size > 0
      ? { rootReferenceIds: [...rootReferenceIds] }
      : {}),
    ...(Object.keys(relationshipCountsByContentEntityId).length > 0
      ? { relationshipCountsByContentEntityId }
      : {}),
    ...(Object.keys(referencesByContentEntityId).length > 0
      ? { referencesByContentEntityId }
      : {}),
  };
}

export function appendSharedNoteSource(
  references: ContentReferences,
  sharedNoteSource?: ContentReferenceSharedNoteSource,
): ContentReferences {
  if (!sharedNoteSource) {
    return references;
  }

  const sharedNoteSources = [
    ...new Map(
      [...(references.sharedNoteSources ?? []), sharedNoteSource].map(
        (source) => [source.sharedResourceId, source],
      ),
    ).values(),
  ];

  return {
    ...references,
    sharedNoteSources,
  };
}
