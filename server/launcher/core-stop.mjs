import { Cause, Effect, Exit } from "effect";
import { io } from "./io.mjs";

const POLL_MS = 100;

/** The requests that a module accepted. They can outlive their connection. */
export function createAcceptedWork() {
  const running = new Set();
  return {
    track(request) {
      running.add(request);
      // Not caught: a request that rejects is a fatal error of the process.
      void request.finally(() => running.delete(request));
    },
    finished: Effect.gen(function* () {
      while (running.size > 0) yield* io(() => Promise.allSettled(running));
    }),
  };
}

export const waitUntil = Effect.fnUntraced(function* (isDone) {
  while (!isDone()) yield* Effect.sleep(POLL_MS);
});

/**
 * Stops each stage after the one before it, and the background parts next to
 * them. Returns the exit code: 0 only when everything finished in the limit.
 */
export const stopParts = Effect.fnUntraced(function* ({
  stages,
  background,
  limitMs,
}) {
  const unfinished = new Set([...stages.flat(), ...background]);
  let exitCode = 0;

  const stopPart = Effect.fnUntraced(function* (part) {
    const exit = yield* Effect.exit(
      Effect.gen(function* () {
        if (part.close) {
          yield* Effect.callback((resume) => {
            part.close(() => resume(Effect.void));
          });
        }
        yield* part.finish;
      }),
    );
    unfinished.delete(part);
    if (Exit.isSuccess(exit)) return;
    exitCode = 1;
    const error = Cause.squash(exit.cause);
    // Driver errors can contain credentials.
    console.error(
      `[core] ${part.name} failed to stop:`,
      error instanceof Error ? error.name : "UnknownError",
    );
  });
  const stopTogether = (parts) =>
    Effect.forEach(parts, stopPart, {
      concurrency: "unbounded",
      discard: true,
    });

  yield* Effect.all(
    [
      Effect.forEach(stages, stopTogether, { discard: true }),
      stopTogether(background),
    ],
    { concurrency: "unbounded", discard: true },
  ).pipe(
    Effect.timeoutOrElse({
      duration: limitMs,
      orElse: () =>
        Effect.sync(() => {
          exitCode = 1;
          const names = [...unfinished].map(({ name }) => name).join(", ");
          console.error(
            `[core] stop reached its limit of ${limitMs} ms; cut before the end: ${names}`,
          );
        }),
    }),
  );
  return exitCode;
});
