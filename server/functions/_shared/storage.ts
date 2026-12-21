import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database as EdgeDatabase } from "@app/common/storage/database.types.ts";
import type { ObjectStorageServiceInterface } from "~/services/object-storage.ts";
import { createBackendStorage } from "~/storage/index.ts";
import type { BackendStorageModules } from "~/storage/types.ts";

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
