import { authForDataClient } from "@/features/auth/utils/data-client-auth";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type { RealtimeClient } from "@supabase/realtime-js";

export function loadRealtime(
  client: CommonDataClient,
): Promise<RealtimeClient> {
  return "loadRealtime" in client
    ? client.loadRealtime()
    : Promise.resolve(client.realtime);
}

export function getRealtimeSession(client: CommonDataClient) {
  return authForDataClient(client).getSession();
}
