import { Effect } from "effect";

/** A thrown error or a rejected promise becomes a normal failure. */
export const attempt = <A>(run: (signal: AbortSignal) => A | Promise<A>) =>
  Effect.tryPromise({
    try: async (signal) => run(signal),
    catch: (error) => error,
  });

export const attemptSync = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });
