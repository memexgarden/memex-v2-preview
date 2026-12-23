import { Cause, Effect, Exit } from "effect";
import { access } from "node:fs/promises";

// Keep Node errors intact. Callers use codes such as ENOENT and EADDRINUSE.
export function io(operation) {
  return Effect.tryPromise({
    try: (signal) => Promise.resolve(operation(signal)),
    catch: (error) => error,
  });
}

// A failed yield exits a generator without entering JavaScript catch or finally.
// Restore the original exception for steps inside those blocks.
export function* guarded(work) {
  const exit = yield* Effect.exit(work);
  if (Exit.isFailure(exit)) {
    if (Cause.hasInterrupts(exit.cause))
      return yield* Effect.failCause(exit.cause);
    throw Cause.squash(exit.cause);
  }
  return exit.value;
}

export function pathExists(filePath) {
  return Effect.isSuccess(io(() => access(filePath)));
}
