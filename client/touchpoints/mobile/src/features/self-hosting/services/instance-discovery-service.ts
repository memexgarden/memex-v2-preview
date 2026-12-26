import type { MemexInstanceDiscovery } from "@app/common/features/self-hosting/types";
import type { InstanceDiscoveryServiceInterface } from "./types";

export class InstanceDiscoveryService implements InstanceDiscoveryServiceInterface {
  async discover(publicOrigin: string): Promise<MemexInstanceDiscovery> {
    // The app start needs this only for a server that it does not know yet.
    const { discoverMemexInstance } =
      await import("@app/common/features/self-hosting/utils/discover-instance");
    return discoverMemexInstance(publicOrigin);
  }
}
