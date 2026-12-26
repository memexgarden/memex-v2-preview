import { Effect } from "effect";
import type { MobileInstanceServiceInterface } from "./types";

export class ExpoMobileInstanceService implements MobileInstanceServiceInterface {
  constructor(
    private readonly deps: {
      reloadAppAsync: (reason: string) => Promise<void>;
    },
  ) {}

  discover(origin: string) {
    return Effect.gen(function* () {
      const { discoverMemexInstance } = yield* Effect.promise(
        () =>
          import("@app/common/features/self-hosting/utils/discover-instance"),
      );
      return yield* Effect.tryPromise({
        try: (signal) => discoverMemexInstance(origin, signal),
        catch: (error) => error,
      });
    });
  }

  reload() {
    return Effect.tryPromise({
      try: () => this.deps.reloadAppAsync("Memex instance changed"),
      catch: (error) => error,
    });
  }
}
