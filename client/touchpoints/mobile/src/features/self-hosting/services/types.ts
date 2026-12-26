import type { MemexInstanceDiscovery } from "@app/common/features/self-hosting/types";

export interface InstanceDiscoveryServiceInterface {
  /** Asks a Memex server for its addresses. Rejects when it does not answer or is not one. */
  discover(publicOrigin: string): Promise<MemexInstanceDiscovery>;
}
