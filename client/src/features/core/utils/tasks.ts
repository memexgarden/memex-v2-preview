import { Effect, Semaphore } from "effect";

export class TaskQueue {
  private readonly lock = Semaphore.makeUnsafe(1);

  run<T>(task: () => Promise<T>): Promise<T> {
    // Accepted writes must drain even after their view closes.
    return Effect.runPromise(
      this.lock.withPermit(
        Effect.tryPromise({
          // Keep the first task off the caller's stack, just like queued tasks.
          try: () => Promise.resolve().then(task),
          catch: (error) => error,
        }),
      ),
    );
  }

  /** A failure rejects. The tasks that wait still run. */
  runEffect<A, E>(task: () => Effect.Effect<A, E>): Promise<A> {
    return Effect.runPromise(this.lock.withPermit(Effect.suspend(task)));
  }
}
