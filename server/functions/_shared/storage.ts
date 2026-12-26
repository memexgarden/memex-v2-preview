import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database as EdgeDatabase } from "@app/common/features/core/database/database.types.ts";
import type { ObjectStorageAccess } from "~/features/object-storage/types";
import { createConfiguredBackendStorage as createBackendStorage } from "~/features/core/live/setup-storage";
import type { BackendStorageModules } from "~/features/core/types.ts";

export type EdgeStorageModules = BackendStorageModules;

export function createEdgeStorage(
  db: SupabaseClient<EdgeDatabase>,
  objects: ObjectStorageAccess,
  getServerTimestamp: () => number,
  options?: { keepUserProfiles?: boolean },
): EdgeStorageModules {
  return createBackendStorage({
    db,
    ...objects,
    ...options,
    getServerTimestamp,
    initDb: () => {
      throw new Error("Use database storage");
    },
  });
}
