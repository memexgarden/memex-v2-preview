import type { Effect } from "effect";
import type { MemexInstanceDiscovery } from "@app/common/features/self-hosting/types";

export interface InstanceDiscoveryServiceInterface {
  /** Asks a Memex server for its addresses. Fails when it does not answer or is not one. */
  discover(
    publicOrigin: string,
  ): Effect.Effect<MemexInstanceDiscovery, unknown>;
}
