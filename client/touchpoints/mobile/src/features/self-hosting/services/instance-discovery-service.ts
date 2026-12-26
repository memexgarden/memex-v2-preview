import { Effect } from "effect";
import type { InstanceDiscoveryServiceInterface } from "./types";

export class InstanceDiscoveryService implements InstanceDiscoveryServiceInterface {
  discover(publicOrigin: string) {
    return Effect.tryPromise({
      try: async () => {
        // The app start needs this only for a server that it does not know yet.
        const { discoverMemexInstance } =
          await import("@app/common/features/self-hosting/utils/discover-instance");
        return discoverMemexInstance(publicOrigin);
      },
      catch: (error) => error,
    });
  }
}
