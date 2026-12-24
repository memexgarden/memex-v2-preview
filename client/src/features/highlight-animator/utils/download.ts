import { Effect } from "effect";

/** Sends a request and reads its answer. A stop ends both. */
export function download<A>({
  request,
  read,
}: {
  request: (signal: AbortSignal) => Promise<Response>;
  read: (response: Response) => Effect.Effect<A, unknown>;
}): Effect.Effect<A, unknown> {
  return Effect.suspend(() => {
    const connection = new AbortController();
    return Effect.tryPromise({
      try: () => request(connection.signal),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap(read),
      Effect.onInterrupt(() => Effect.sync(() => connection.abort())),
    );
  });
}
