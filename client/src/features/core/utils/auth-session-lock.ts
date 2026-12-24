const LOCK_ACQUIRE_TIMEOUT_MS = 10_000;

/**
 * Runs the work under the Web Lock that every writer of this stored session
 * holds, in each tab and extension context. Fails when the lock is not free
 * in time.
 */
export const requestAuthSessionLock = <T>({
  lock,
  storageKey,
  run,
}: {
  lock: Pick<LockManager, "request">;
  storageKey: string;
  run: () => Promise<T>;
}): Promise<T> =>
  lock.request(
    `lock:${storageKey}`,
    { signal: AbortSignal.timeout(LOCK_ACQUIRE_TIMEOUT_MS) },
    run,
  );
