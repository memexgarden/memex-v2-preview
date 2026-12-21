import { Effect, Semaphore } from "effect";

export function saveWithProgress<T>(params: {
  items: T[];
  concurrency: number;
  save: (item: T) => Effect.Effect<void, unknown>;
  checkpoint?: Effect.Effect<void, unknown>;
}) {
  return Effect.gen(function* () {
    const lock = yield* Semaphore.make(1);
    let finished = 0;
    yield* Effect.forEach(
      params.items,
      (item) =>
        Effect.gen(function* () {
          yield* params.save(item);
          if (params.checkpoint && ++finished % 25 === 0) {
            yield* lock.withPermit(params.checkpoint);
          }
        }),
      { concurrency: params.concurrency, discard: true },
    );
    // Staging may have recorded failures even if no saves remain.
    if (params.checkpoint) yield* params.checkpoint;
  });
}
