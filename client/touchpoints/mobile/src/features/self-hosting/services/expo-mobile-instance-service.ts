import { Effect } from "effect";
import type { MobileInstanceServiceInterface } from "./types";

export class ExpoMobileInstanceService implements MobileInstanceServiceInterface {
  constructor(
    private readonly deps: {
      reloadAppAsync: (reason: string) => Promise<void>;
    },
  ) {}

  discover(origin: string) {
    // The app start needs this only for a server that it does not know yet.
    return Effect.tryPromise({
      try: () =>
        import("@app/common/features/self-hosting/utils/discover-instance"),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap(({ discoverMemexInstanceEffect }) =>
        discoverMemexInstanceEffect(origin),
      ),
    );
  }

  reload() {
    return Effect.tryPromise({
      try: () => this.deps.reloadAppAsync("Memex instance changed"),
      catch: (error) => error,
    });
  }
}
