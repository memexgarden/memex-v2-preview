import type { ContentEntity } from "@app/common/features/page-interactions/types";

function resolveSearchContentEntityByAnyId(
  contentEntities: Record<string, ContentEntity>,
  id: string,
): ContentEntity | undefined {
  const direct = contentEntities[id];
  if (direct) {
    return direct;
  }
  return Object.values(contentEntities).find((entity) => {
    const runtimeEntity = entity as ContentEntity & {
      content_id?: string;
      contentEntityId?: string;
      userLibraryId?: string;
    };
    return (
      runtimeEntity.id === id ||
      runtimeEntity.content_id === id ||
      runtimeEntity.contentEntityId === id ||
      runtimeEntity.userLibraryId === id
    );
  });
}
export function getContentEntitySetEntityReadinessKey(
  ids: string[] | undefined,
  contentEntities: Record<string, ContentEntity>,
): string | undefined {
  return ids
    ?.map((id) => {
      const entity = resolveSearchContentEntityByAnyId(contentEntities, id);
      if (entity == null) {
        return `${id}:missing`;
      }
      return [
        id,
        entity.id,
        entity.type,
        entity.updated_at ?? entity.created_at ?? "",
      ].join(":");
    })
    .join("|");
}
