import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database as EdgeDatabase } from "@app/common/features/core/database/database.types.ts";
import type { EdgeStorageModules } from "./storage.ts";

export interface BackendStorageModuleDeps {
  db: SupabaseClient<EdgeDatabase>;
  getServerTimestamp: () => number;
}

export type BackendStorageModules = EdgeStorageModules;
