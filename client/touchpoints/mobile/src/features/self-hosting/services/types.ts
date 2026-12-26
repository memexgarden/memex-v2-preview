import type { Effect } from "effect";
import type { MemexInstanceDiscovery } from "@app/common/features/self-hosting/types";

export interface MobileInstanceServiceInterface {
  discover(origin: string): Effect.Effect<MemexInstanceDiscovery, unknown>;
  reload(): Effect.Effect<void, unknown>;
}
