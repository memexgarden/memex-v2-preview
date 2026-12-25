import { Effect } from "effect";
import { attempt } from "./attempt";

export function readExtensionStorage<T>(
  key: string,
): Effect.Effect<T | undefined, unknown> {
  return attempt(() => chrome.storage.local.get(key)).pipe(
    Effect.map((result) => result[key] as T | undefined),
  );
}

export function writeExtensionStorage(
  key: string,
  value: unknown,
): Effect.Effect<void, unknown> {
  return attempt(() => chrome.storage.local.set({ [key]: value }));
}

/**
 * Runs the work while no other extension context changes the item of this key.
 * Keep requests to a server out of the work: every other change waits for it.
 */
export function withStorageLock<A>(
  key: string,
  work: Effect.Effect<A, unknown>,
  locks: Pick<LockManager, "request"> = navigator.locks,
): Effect.Effect<A, unknown> {
  return Effect.acquireUseRelease(
    attempt(
      () =>
        new Promise<() => void>((resolve, reject) => {
          locks.request(key, () => new Promise<void>(resolve)).catch(reject);
        }),
    ),
    () => Effect.uninterruptible(work),
    (release) => Effect.sync(release),
  );
}
