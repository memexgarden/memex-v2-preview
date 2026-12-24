import { Effect, Fiber } from "effect";

export const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export function sleepWithSignal(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : new Error("Operation aborted"),
    );
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal?.reason instanceof Error
          ? signal.reason
          : new Error("Operation aborted"),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** The caller can leave. The shared work continues for the other callers. */
export function joinWithSignal<A>(
  fiber: Fiber.Fiber<A, unknown>,
  signal?: AbortSignal,
): Effect.Effect<A, unknown> {
  if (!signal) return Fiber.join(fiber);
  const aborted = Effect.callback<never, unknown>((resume) => {
    const onAbort = () =>
      resume(
        Effect.fail(
          signal.reason instanceof Error
            ? signal.reason
            : new Error("Operation aborted"),
        ),
      );
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", onAbort));
  });
  return Effect.raceFirst(aborted, Fiber.join(fiber));
}
