import { Effect, Semaphore } from "effect";
import { attempt } from "./attempt";
import { runBoundaryEffect } from "./boundary-effect";

type SyncFactory<T> = () => T;
type AsyncFactory<T> = () => Promise<T>;

export function memoizeSyncFactory<T>(factory: SyncFactory<T>): SyncFactory<T> {
  let value: T | undefined;

  return () => {
    if (value === undefined) {
      value = factory();
    }
    return value;
  };
}

/**
 * All functions of a process share these services, so a kept failure would
 * break every later request. The service interfaces await a Promise.
 */
export function memoizeAsyncFactory<T>(
  factory: AsyncFactory<T>,
): AsyncFactory<T> {
  const permit = Semaphore.makeUnsafe(1);
  let created: { value: T } | undefined;

  const create = Effect.suspend(() =>
    created
      ? Effect.succeed(created.value)
      : attempt(factory).pipe(
          Effect.tap((value) =>
            Effect.sync(() => {
              created = { value };
            }),
          ),
        ),
  ).pipe(permit.withPermit);

  return async () => (created ? created.value : runBoundaryEffect(create));
}
