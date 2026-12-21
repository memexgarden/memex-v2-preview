import type {
  AnnotationEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";

export function annotationIsHiddenFromRequester(
  entity: ContentReferences["contentEntities"][number],
  requesterUserId: string | null | undefined,
): entity is AnnotationEntity {
  return (
    entity.type === "annotation" &&
    entity.private === true &&
    entity.user_id !== requesterUserId
  );
}
