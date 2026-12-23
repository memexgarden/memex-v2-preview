import { type Cause, Effect, Exit } from "effect";
import { runBoundaryEffect } from "./boundary-effect";

function normalizeConcurrency(concurrency: number): number {
  if (!Number.isFinite(concurrency) || concurrency < 1) {
    return 1;
  }
  return Math.floor(concurrency);
}

/**
 * Runs disposable read work with bounded concurrency in input order.
 * Interrupts running peers and stops dispatching remaining items on the first
 * failure or caller interruption.
 */
export function mapReadsWithConcurrencyEffect<T, R, E>(params: {
  items: readonly T[];
  concurrency: number;
  mapper: (item: T, index: number) => Effect.Effect<R, E>;
}): Effect.Effect<R[], E> {
  if (params.items.length === 0) {
    return Effect.succeed([]);
  }

  return Effect.forEach(
    params.items,
    (item, index) => Effect.suspend(() => params.mapper(item, index)),
    { concurrency: normalizeConcurrency(params.concurrency) },
  );
}

/**
 * Runs already-accepted independent mutations with bounded concurrency in input
 * order. On failure, stops dispatching remaining items and drains in-flight
 * peers before failing with the first error.
 */
export function mapMutationsWithConcurrencyEffect<T, R, E>(params: {
  items: readonly T[];
  concurrency: number;
  mapper: (item: T, index: number) => Effect.Effect<R, E>;
}): Effect.Effect<R[], E> {
  return Effect.gen(function* () {
    if (params.items.length === 0) {
      return [];
    }

    const results = Array.from<R>({ length: params.items.length });
    // Interrupting a fiber cannot undo an already-issued write. Stop starting
    // new mutations on failure, then report the first error after active peers settle.
    let failure: Cause.Cause<E> | undefined;

    yield* Effect.forEach(
      params.items,
      (item, index) =>
        Effect.gen(function* () {
          if (failure) {
            return;
          }
          const result = yield* Effect.exit(
            Effect.suspend(() => params.mapper(item, index)),
          );
          if (Exit.isSuccess(result)) {
            results[index] = result.value;
            return;
          }
          failure ??= result.cause;
        }),
      { concurrency: normalizeConcurrency(params.concurrency), discard: true },
    );

    if (failure) {
      return yield* Effect.failCause(failure);
    }

    return results;
  });
}

/**
 * Promise boundary for already-accepted independent mutations with bounded
 * concurrency, input ordering, and peer-drain semantics on failure.
 */
export function mapWithConcurrency<T, R>(params: {
  items: readonly T[];
  concurrency: number;
  mapper: (item: T, index: number) => Promise<R>;
}): Promise<R[]> {
  return runBoundaryEffect(
    mapMutationsWithConcurrencyEffect({
      items: params.items,
      concurrency: params.concurrency,
      mapper: (item, index) =>
        Effect.tryPromise({
          try: () => params.mapper(item, index),
          catch: (error) => error,
        }),
    }),
  );
}
