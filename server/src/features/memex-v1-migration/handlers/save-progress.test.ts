import { Deferred, Effect, Result } from "effect";
import { expect, it } from "vitest";
import { saveWithProgress } from "../utils/save-progress";

it("flushes staging errors even if no pages are left to save", async () => {
  const checkpoints: number[] = [];
  await Effect.runPromise(
    saveWithProgress({
      items: [],
      concurrency: 2,
      save: () => Effect.die("Unexpected save"),
      checkpoint: Effect.sync(() => {
        checkpoints.push(0);
      }),
    }),
  );
  expect(checkpoints).toEqual([0]);
});

it("continues past a slow first page and checkpoints every 25 completed saves", async () => {
  const checkpoints: number[] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>();
      let completed = 0;
      yield* saveWithProgress({
        items: Array.from({ length: 51 }, (_, index) => index),
        concurrency: 2,
        save: (index) =>
          Effect.gen(function* () {
            if (index === 0) yield* Deferred.await(release);
            completed++;
          }),
        checkpoint: Effect.gen(function* () {
          checkpoints.push(completed);
          if (completed === 50) yield* Deferred.succeed(release, undefined);
        }),
      });
    }),
  );
  expect(checkpoints).toEqual([25, 50, 51]);
});

it("drains in-flight saves before returning a checkpoint failure and starts no more", async () => {
  const started: number[] = [];
  const completed: number[] = [];
  const failure = new Error("Checkpoint failed");
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>();
      return yield* Effect.result(
        saveWithProgress({
          items: Array.from({ length: 30 }, (_, index) => index),
          concurrency: 2,
          save: (index) =>
            Effect.gen(function* () {
              started.push(index);
              if (index === 0) {
                yield* Deferred.await(release);
                yield* Effect.yieldNow;
              }
              completed.push(index);
            }),
          checkpoint: Effect.gen(function* () {
            yield* Deferred.succeed(release, undefined);
            return yield* Effect.fail(failure);
          }),
        }),
      );
    }),
  );
  expect(result).toEqual(Result.fail(failure));
  expect(started).toHaveLength(26);
  expect(completed.sort()).toEqual(started.sort());
});
