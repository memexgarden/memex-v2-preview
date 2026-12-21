import type { ContentEntity } from "@app/common/features/page-interactions/types";

/**
 * Plugin-facing global-cache contract. Keep this outside BaseGlobalUILogic so
 * plugins can depend on the cache shape without importing their composition
 * root.
 */
export type CachedContentEntity = ContentEntity & {
  unsaved?: boolean;
};
