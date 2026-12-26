import { Deferred, Effect } from "effect";
import type { QdrantSearchStorageInterface } from "../storage/types";
import { compileDirectQdrantUserScope } from "./qdrant-scope";

// Shared across dashboard tabs and requests in one functions process.
// Skip speculative reads under load instead of queuing work behind a search.
const MAX_ACTIVE_WARM_UPS = 2;
const MAX_RECENT_LIBRARIES = 512;
const WARM_UP_INTERVAL_MS = 120_000;
const recentLibraries = new Map<string, number>();
const activeWarmUps = new Set<() => void>();
let foregroundSearches = 0;

export function beginForegroundSearch(): () => void {
  foregroundSearches++;
  for (const stop of activeWarmUps) stop();
  return () => {
    foregroundSearches--;
  };
}

/** Ends without an error when the caller leaves or a search starts. */
export function warmQdrantLibrary(
  storage: QdrantSearchStorageInterface,
  userId: string,
  signal: AbortSignal,
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    if (
      signal.aborted ||
      foregroundSearches ||
      activeWarmUps.size >= MAX_ACTIVE_WARM_UPS
    ) {
      return Effect.void;
    }
    const key = `${storage.getSyncTarget()}:${userId}`;
    const now = Date.now();
    const lastStart = recentLibraries.get(key);
    if (lastStart !== undefined && now - lastStart < WARM_UP_INTERVAL_MS) {
      return Effect.void;
    }

    const { filter } = compileDirectQdrantUserScope(userId);
    recentLibraries.delete(key);
    recentLibraries.set(key, now);
    if (recentLibraries.size > MAX_RECENT_LIBRARIES) {
      const oldest = recentLibraries.keys().next();
      if (!oldest.done) recentLibraries.delete(oldest.value);
    }

    const stopped = Deferred.makeUnsafe<void>();
    const stop = () => {
      Deferred.doneUnsafe(stopped, Effect.void);
    };
    signal.addEventListener("abort", stop, { once: true });
    activeWarmUps.add(stop);
    return Effect.raceFirst(
      storage.warmLibraryIndex(filter),
      Deferred.await(stopped),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          signal.removeEventListener("abort", stop);
          activeWarmUps.delete(stop);
        }),
      ),
    );
  });
}
