import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database as EdgeDatabase } from "@app/common/features/core/database/database.types.ts";
import type { ObjectStorageServiceInterface } from "@app/common/features/object-storage/types";
import { createConfiguredBackendStorage as createBackendStorage } from "~/features/core/live/setup-storage";
import type { BackendStorageModules } from "~/features/core/types.ts";

export type EdgeStorageModules = BackendStorageModules;

export function createEdgeStorage(
  db: SupabaseClient<EdgeDatabase>,
  objectStorage: ObjectStorageServiceInterface,
  getServerTimestamp: () => number,
): EdgeStorageModules {
  return createBackendStorage({
    db,
    objectStorage,
    getServerTimestamp,
    initDb: () => {
      throw new Error("Use database storage");
    },
  });
}
