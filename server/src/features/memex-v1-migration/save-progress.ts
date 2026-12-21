import { Effect, Exit, Semaphore } from "effect";

export function saveWithProgress<T>(params: {
  items: T[];
  concurrency: number;
  save: (item: T) => Effect.Effect<void, unknown>;
  checkpoint?: Effect.Effect<void, unknown>;
}) {
  return Effect.gen(function* () {
    const lock = yield* Semaphore.make(1);
    let finished = 0;
    // Interrupting a save fiber cannot cancel an already-issued database write.
    // Stop dispatching on failure, then report it after active saves settle.
    let failure: Exit.Exit<void, unknown> | undefined;
    const drain = (work: Effect.Effect<void, unknown>) =>
      Effect.gen(function* () {
        if (failure) return;
        const result = yield* Effect.exit(work);
        if (Exit.isFailure(result)) failure ??= result;
      });
    yield* Effect.forEach(
      params.items,
      (item) =>
        Effect.gen(function* () {
          if (failure) return;
          yield* drain(params.save(item));
          if (failure) return;
          if (params.checkpoint && ++finished % 25 === 0) {
            yield* lock.withPermit(drain(params.checkpoint));
          }
        }),
      { concurrency: params.concurrency, discard: true },
    );
    if (failure) return yield* failure;
    // Staging may have recorded failures even if no saves remain.
    if (params.checkpoint) yield* params.checkpoint;
  });
}
