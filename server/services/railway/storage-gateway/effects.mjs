// The service imports the modules of Effect that it uses. The package root
// loads all of Effect, which costs the self-hosted core about 30 MB.
import * as Effect from "effect/Effect";

/**
 * A Promise operation. Its failure keeps the original error, and `run` gets a
 * signal that aborts when nobody waits for the result any more.
 */
export const attempt = (run) =>
  Effect.tryPromise({ try: (signal) => run(signal), catch: (error) => error });

/** Synchronous work that can throw. */
export const attemptSync = (run) =>
  Effect.try({ try: run, catch: (error) => error });
