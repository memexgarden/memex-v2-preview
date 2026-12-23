import { Effect } from "effect";

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  // A zero delay must still yield a browser task so the ribbon can render.
  const wait = Effect.callback<void>((resume) => {
    const timer = setTimeout(() => resume(Effect.void), ms);
    return Effect.sync(() => clearTimeout(timer));
  });
  return Effect.runPromise(wait, { signal }).catch((error) => {
    if (signal?.aborted) throw signal.reason;
    throw error;
  });
}
