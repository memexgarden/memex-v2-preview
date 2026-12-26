import { Effect, Exit } from "effect";

/**
 * Runs a write in `startTask`, a call of `executeTask`. The task keeps
 * the failure, and the caller also gets the result. Rule W: the write finishes
 * after the page closes.
 */
export function taskResult<A>(
  startTask: (task: () => Effect.Effect<void, unknown>) => Promise<void>,
  write: Effect.Effect<A, unknown>,
): Effect.Effect<A, unknown> {
  return Effect.suspend(() => {
    let result: Exit.Exit<A, unknown> = Exit.interrupt();
    const task = write.pipe(
      Effect.onExit((exit) =>
        Effect.sync(() => {
          result = exit;
        }),
      ),
      Effect.asVoid,
      Effect.uninterruptible,
    );
    return Effect.promise(() => startTask(() => task)).pipe(
      Effect.flatMap(() => result),
    );
  });
}
