import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@app/common/features/core/database/database.types";

export type BackendDatabase = Database;
export type BackendDatabaseClient = SupabaseClient<BackendDatabase>;
