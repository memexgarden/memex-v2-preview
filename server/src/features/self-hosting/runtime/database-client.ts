import { createClient } from "@supabase/supabase-js";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackendDatabase } from "../../core/database/database";
import { getEnv, requireEnv } from "../../core/utils/env";
import { resolveApiRouting } from "~/features/core/utils/api-routing";

export function createRoutedDatabaseClient({
  logger,
  fetch: fetchImpl = globalThis.fetch,
  key = requireEnv("MEMEX_SERVICE_ROLE_KEY"),
  authorization,
}: {
  logger: LoggerServiceInterface;
  fetch?: typeof globalThis.fetch;
  key?: string;
  authorization?: string;
}) {
  const routing = resolveApiRouting(getEnv);
  return createClient<BackendDatabase>(routing.publicUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: routing.clientFetch(fetchImpl, logger),
      ...(authorization ? { headers: { Authorization: authorization } } : {}),
    },
  });
}
