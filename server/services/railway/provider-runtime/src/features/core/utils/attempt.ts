import { Effect } from "effect";

/** Runs a call that gives a Promise. Its rejection is the expected failure. */
export function attempt<Result>(
  work: (signal: AbortSignal) => PromiseLike<Result> | Result,
): Effect.Effect<Result, unknown> {
  return Effect.tryPromise({
    try: async (signal) => work(signal),
    catch: (error) => error,
  });
}

/** Fails with the reason of the signal as soon as it aborts. */
export function untilAborted<Result>(
  signal: AbortSignal,
  work: Effect.Effect<Result, unknown>,
): Effect.Effect<Result, unknown> {
  const aborted = Effect.callback<never, unknown>((resume) => {
    const abort = () => resume(Effect.fail(signal.reason));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", abort));
  });
  return Effect.raceFirst(aborted, Effect.interruptible(work));
}

/**
 * Reports a failed clean-up step, so that the steps after it still run. Says
 * what could stay behind, without its path or content.
 */
export function cleanUp(
  release: Effect.Effect<unknown, unknown>,
  details: { resource: string; [detail: string]: string },
): Effect.Effect<void> {
  return release.pipe(
    Effect.asVoid,
    Effect.catch((error) =>
      Effect.sync(() => {
        const code = error instanceof Error && "code" in error && error.code;
        console.error("Provider run clean-up failed", {
          ...details,
          errorType:
            code || (error instanceof Error ? error.name : typeof error),
        });
      }),
    ),
  );
}
