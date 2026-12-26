import { isGloballySharedUserSelector } from "@app/common/features/page-interactions/utils/is-globally-shared-user-selector";
import type { ContentEntity } from "./save-content-entity-shared";

/** Content without an owner and shared selectors belong to no single account. */
export function belongsToAnotherAccount(
  entity: { type: string; user_id: string | null; metadata: unknown },
  userId: string,
): boolean {
  return (
    entity.user_id != null &&
    entity.user_id !== userId &&
    !isGloballySharedUserSelector({
      type: entity.type as ContentEntity["type"],
      metadata: entity.metadata as Record<string, unknown>,
    })
  );
}
