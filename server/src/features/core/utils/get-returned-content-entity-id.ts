import type { ContentEntity } from "@app/common/features/page-interactions/types";

export function getReturnedContentEntityId(
  entity: ContentEntity,
): string | null {
  const returnedContentEntityId =
    typeof (entity as { contentEntityId?: unknown }).contentEntityId ===
    "string"
      ? ((entity as { contentEntityId?: string }).contentEntityId ?? null)
      : null;

  if (returnedContentEntityId?.trim().length) {
    return returnedContentEntityId;
  }

  return typeof entity.id === "string" && entity.id.trim().length > 0
    ? entity.id
    : null;
}
