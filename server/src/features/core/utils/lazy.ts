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

/** Keeps the first result. A failed factory runs again on the next call. */
export function memoizeAsyncFactory<T>(
  factory: AsyncFactory<T>,
): AsyncFactory<T> {
  let promise: Promise<T> | null = null;

  return async () => {
    if (!promise) {
      const pending = factory();
      promise = pending;
      pending.catch(() => {
        if (promise === pending) promise = null;
      });
    }
    return promise;
  };
}
