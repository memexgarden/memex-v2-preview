import { Effect } from "effect";
import type { InstanceDiscoveryServiceInterface } from "./types";

export class InstanceDiscoveryService implements InstanceDiscoveryServiceInterface {
  discover(publicOrigin: string) {
    // The app start needs this only for a server that it does not know yet.
    return Effect.tryPromise({
      try: () =>
        import("@app/common/features/self-hosting/utils/discover-instance"),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap(({ discoverMemexInstance }) =>
        Effect.tryPromise({
          try: () => discoverMemexInstance(publicOrigin),
          catch: (error) => error,
        }),
      ),
    );
  }
}
