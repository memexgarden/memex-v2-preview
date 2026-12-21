/// <reference lib="deno.ns" />
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { Database as EdgeDatabase } from "./vendored/common/storage/database.types.ts";
import type { EdgeStorageModules } from "./storage.ts";

export interface BackendStorageModuleDeps {
  db: SupabaseClient<EdgeDatabase>;
  getServerTimestamp: () => number;
}

export type BackendStorageModules = EdgeStorageModules;
