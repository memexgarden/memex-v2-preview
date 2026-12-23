import { Effect } from "effect";

export interface StorageReadOptions {
  signal?: AbortSignal;
}

// PostgREST builders expose abortSignal at runtime even after maybeSingle
// narrows their type. Browser storage and shared cache promises do not.
type ReadRequest<A> = PromiseLike<A> & {
  abortSignal?(signal: AbortSignal): PromiseLike<A>;
};

export async function readStorage<A>(
  options: StorageReadOptions | undefined,
  start: () => ReadRequest<A>,
): Promise<A> {
  const signal = options?.signal;
  if (!signal) return start();
  signal.throwIfAborted();

  let onAbort: (() => void) | undefined;
  try {
    const value = await new Promise<A>((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      const request = start();
      const pending = request.abortSignal?.(signal) ?? request;
      pending.then(resolve, reject);
    });
    signal.throwIfAborted();
    return value;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export function storageReadEffect<A>(
  start: (options: StorageReadOptions) => ReadRequest<A>,
): Effect.Effect<A> {
  return Effect.promise((signal) =>
    readStorage({ signal }, () => start({ signal })),
  );
}

export async function readDatabase<
  Result extends { data: unknown; error: unknown },
>(
  options: StorageReadOptions | undefined,
  start: () => ReadRequest<Result>,
): Promise<Result["data"]> {
  const { data, error } = await readStorage(options, start);
  options?.signal?.throwIfAborted();
  if (error) throw error;
  return data;
}
