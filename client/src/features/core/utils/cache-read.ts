import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { Effect } from "effect";

export function cacheRead<A>(read: (signal: AbortSignal) => Promise<A>) {
  return Effect.tryPromise({ try: read, catch: (error) => error });
}

/** Preserve the abort reason at a Promise boundary, including for a driver that ignores cancellation. */
export function runCacheRead<A>(
  work: Effect.Effect<A, unknown>,
  signal?: AbortSignal | null,
): Promise<A> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return Effect.runPromise(work, { signal: signal ?? undefined }).catch(
    (error) => {
      throw signal?.aborted ? signal.reason : error;
    },
  );
}

export interface PendingCacheRead<A> {
  promise: Promise<A>;
  cancel(): void;
}

export function startCacheRead<A>(
  work: Effect.Effect<A, unknown>,
  owner: AbortSignal,
): PendingCacheRead<A> {
  const lifetime = new AbortController();
  const cancel = () => lifetime.abort();
  const signal = combineSignals(owner, lifetime.signal);
  return { promise: runCacheRead(work, signal).finally(cancel), cancel };
}
