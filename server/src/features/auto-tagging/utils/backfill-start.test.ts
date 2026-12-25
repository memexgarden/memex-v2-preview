import { Effect, Fiber } from "effect";
import { expect, it, vi } from "vitest";
import { startAutoTaggingBackfill } from "./backfill-start";

function setUp(trigger: () => Effect.Effect<void, unknown>) {
  const failed: unknown[] = [];
  const captureException = vi.fn();
  const deps = {
    storage: {
      autoTagging: {
        failQueuedBackfillRows: (input: unknown) =>
          Effect.sync(() => {
            failed.push(input);
          }),
      },
    },
    services: {
      backendSentry: { captureException },
      autoTaggingBackfillRunner: { trigger },
    },
  } as unknown as Parameters<typeof startAutoTaggingBackfill>[0]["deps"];
  const work = startAutoTaggingBackfill({ deps, batchId: "batch-1" });
  const start = () => Effect.runPromise(work);
  return { work, start, failed, captureException };
}

it("leaves the items queued when the workers take the backfill", async () => {
  const { start, failed } = setUp(() => Effect.void);
  expect(await start()).toBe(true);
  expect(failed).toEqual([]);
});

it("fails the queued items with the reason when the workers are away", async () => {
  const { start, failed, captureException } = setUp(() =>
    Effect.fail(new Error("Workers are away")),
  );
  expect(await start()).toBe(false);
  expect(failed).toEqual([{ batchId: "batch-1", message: "Workers are away" }]);
  expect(captureException).toHaveBeenCalledTimes(1);
});

it("still fails the queued items when the caller leaves before the answer", async () => {
  const sent = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const { work, failed } = setUp(() =>
    Effect.tryPromise({
      try: () => {
        sent.resolve();
        return answer.promise;
      },
      catch: (error) => error,
    }),
  );
  const fiber = Effect.runFork(work);
  await sent.promise;

  const stopped = Effect.runPromise(Fiber.interrupt(fiber));
  answer.reject(new Error("Workers are away"));
  await stopped;

  expect(failed).toEqual([{ batchId: "batch-1", message: "Workers are away" }]);
});
