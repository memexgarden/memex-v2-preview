import { Cause, type Duration, Effect, Exit, Fiber, Option } from "effect";

/**
 * How long the steps of a background job that must not be cut may hold a stop.
 * The launcher kills a worker 10 seconds after it asked it to stop, and the
 * end of the process itself needs a part of that time.
 */
export const JOB_STOP_LIMIT = "8 seconds";

/**
 * Runs work of which some steps must not be cut, such as a payment and its
 * record. A stop ends the work at its next interruptible step and waits for
 * the steps before it, but not longer than `limit`: the process has to end
 * before its supervisor kills it. Work that is late by then is given up as a
 * kill would do.
 */
export function stopWithin<A, E>(
  work: Effect.Effect<A, E>,
  options: { limit: Duration.Input; onLimit: () => void },
): Effect.Effect<A, E> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkDetach(work, { startImmediately: true });
      return yield* restore(Fiber.join(fiber)).pipe(
        Effect.onInterrupt(() =>
          Fiber.interrupt(fiber).pipe(
            Effect.timeoutOption(options.limit),
            Effect.map((ended) => {
              if (Option.isNone(ended)) options.onLimit();
            }),
          ),
        ),
      );
    }),
  );
}

/**
 * Runs accepted work that must finish, such as a paid call. A stop ends only
 * the wait. The work goes on, and `onLateFailure` gets a failure that nobody
 * waits for any more.
 */
export function finishAfterStop<A, E>(
  work: Effect.Effect<A, E>,
  options: { onLateFailure: (error: unknown) => void },
): Effect.Effect<A, E> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkDetach(work, { startImmediately: true });
      return yield* restore(Fiber.join(fiber)).pipe(
        Effect.onInterrupt(() =>
          Effect.forkDetach(
            Effect.map(Fiber.await(fiber), (exit) => {
              if (Exit.isFailure(exit)) {
                options.onLateFailure(Cause.squash(exit.cause));
              }
            }),
          ),
        ),
      );
    }),
  );
}

/** Runs the finalizer only for a stop, not for a failure or a defect. */
export function onStop<A, E>(
  work: Effect.Effect<A, E>,
  finalizer: () => Effect.Effect<void>,
): Effect.Effect<A, E> {
  return Effect.onExit(work, (exit) =>
    Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
      ? finalizer()
      : Effect.void,
  );
}
