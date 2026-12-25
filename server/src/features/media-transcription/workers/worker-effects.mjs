import { Effect } from "effect";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTimeoutError } from "./worker-errors.mjs";

/** A Promise step of an Effect. A stop of the Effect aborts its signal. */
export function attempt(run) {
  return Effect.tryPromise({
    try: async (signal) => run(signal),
    catch: (error) => error,
  });
}

/** A step that can throw: a throw elsewhere in an Effect passes its handlers. */
export function attemptSync(run) {
  return Effect.try({ try: run, catch: (error) => error });
}

/**
 * Sends a request. The end of the caller's scope also ends the response body:
 * read it before the scope ends.
 */
export function fetchResponse(url, init) {
  return Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    return yield* attempt(() => fetch(url, { ...init, signal }));
  });
}

/** Stops the work at its limit. The error gets its stage from `toError`. */
export function withTimeLimit(
  work,
  { message, milliseconds, toError = (error) => error },
) {
  return Effect.timeoutOrElse(work, {
    duration: milliseconds,
    orElse: () =>
      Effect.fail(
        toError(createTimeoutError(`${message} after ${milliseconds}ms`)),
      ),
  });
}

/** Gives the work its own folder and removes it when the work ends. */
export function withTempDir(prefix, use) {
  return Effect.acquireUseRelease(
    attempt(() => mkdtemp(join(tmpdir(), prefix))),
    use,
    removeDirectory,
  );
}

export function removeDirectory(path) {
  return attempt(() =>
    // A stopped file write can still end while the folder is removed.
    rm(path, { force: true, maxRetries: 3, recursive: true }),
  );
}
