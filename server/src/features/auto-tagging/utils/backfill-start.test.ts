import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { startAutoTaggingBackfill } from "./backfill-start";

function setUp(trigger: () => Promise<void>) {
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
  const start = () =>
    Effect.runPromise(startAutoTaggingBackfill({ deps, batchId: "batch-1" }));
  return { start, failed, captureException };
}

it("leaves the items queued when the workers take the backfill", async () => {
  const { start, failed } = setUp(async () => undefined);
  expect(await start()).toBe(true);
  expect(failed).toEqual([]);
});

it("fails the queued items with the reason when the workers are away", async () => {
  const { start, failed, captureException } = setUp(() =>
    Promise.reject(new Error("Workers are away")),
  );
  expect(await start()).toBe(false);
  expect(failed).toEqual([{ batchId: "batch-1", message: "Workers are away" }]);
  expect(captureException).toHaveBeenCalledTimes(1);
});
