// The service imports the modules of Effect that it uses. The package root
// loads all of Effect, which costs the self-hosted core about 30 MB.
import * as Effect from "effect/Effect";

// Callers read the status and code of the original error, so it stays as it is.
export const attempt = (run) =>
  Effect.tryPromise({ try: (signal) => run(signal), catch: (error) => error });

export const attemptSync = (run) =>
  Effect.try({ try: run, catch: (error) => error });
