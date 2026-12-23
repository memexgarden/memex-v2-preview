import { Effect, Semaphore } from "effect";
import { runFetchEffect } from "../../core/utils/run-fetch-effect";

const MEMEX_V1_DATABASE_WRITE_CONCURRENCY = 20;

export function createDatabaseWriteLimitedFetch(): typeof globalThis.fetch {
  const writes = Semaphore.makeUnsafe(MEMEX_V1_DATABASE_WRITE_CONCURRENCY);
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const url = request?.url ?? input.toString();
    const isPostgrestWrite =
      url.includes("/api/v1/rest/") && method !== "GET" && method !== "HEAD";
    const execute = () => globalThis.fetch(input, init);
    if (!isPostgrestWrite) {
      return execute();
    }
    // An aborted call leaves the queue. A write that was sent keeps its slot
    // until its request ends.
    return runFetchEffect(
      writes.withPermit(
        Effect.uninterruptible(
          Effect.tryPromise({ try: execute, catch: (error) => error }),
        ),
      ),
      input,
      init,
    );
  };
}
