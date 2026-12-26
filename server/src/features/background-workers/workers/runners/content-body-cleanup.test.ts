import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RequestCancelledError } from "../../../core/utils/boundary-effect";
import { ContentBodyCleanupLogic } from "../../../content-bodies/logic/content-body-cleanup-logic";
import { createContentBodyCleanupRunner } from "./content-body-cleanup";

const HOUR_MS = 60 * 60_000;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(due: number, onBatch: () => Promise<void> = async () => {}) {
  const queue = { due, batches: 0 };
  const finishCheck = vi.fn();
  const captureException = vi.fn();
  const logic = new ContentBodyCleanupLogic({
    sentry: { captureException },
    contentBodies: { removeBodies: async () => {} },
    maintenance: {
      processDeletionBatch: async ({ limit }: { limit: number }) => {
        queue.batches += 1;
        await onBatch();
        const removed = Math.min(limit, queue.due);
        queue.due -= removed;
        return { removed, failed: 0 };
      },
    },
  } as unknown as ConstructorParameters<typeof ContentBodyCleanupLogic>[0]);
  const runner = createContentBodyCleanupRunner({
    activity: {
      beginWorkCheck: () => finishCheck,
      noteWorkActivity: () => {},
      setPendingWork: () => {},
    },
    consoleLike: { log: () => {}, error: () => {} },
    createDependencies: () => ({ logic, sentry: { captureException } }),
  });
  return { runner, queue, finishCheck, captureException };
}

it("drains all due files at the start and again after each hour", async () => {
  const { runner, queue, finishCheck } = setup(250);
  await runner.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(queue).toEqual({ due: 0, batches: 4 });

  queue.due = 120;
  await vi.advanceTimersByTimeAsync(HOUR_MS - 1);
  expect(queue.due).toBe(120);
  await vi.advanceTimersByTimeAsync(1);
  expect(queue.due).toBe(0);

  // Reported work would restart the idle time on every hourly run.
  expect(finishCheck.mock.calls).toEqual([[], []]);
  await runner.stop();
  queue.due = 1;
  await vi.advanceTimersByTimeAsync(2 * HOUR_MS);
  expect(queue.due).toBe(1);
});

it("runs again after a failed run", async () => {
  let isDown = true;
  const { runner, queue, captureException } = setup(1, async () => {
    if (isDown) throw new Error("Database is down");
  });
  await runner.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(captureException).toHaveBeenCalledTimes(1);
  isDown = false;
  await vi.advanceTimersByTimeAsync(HOUR_MS);
  expect(queue.due).toBe(0);
  await runner.stop();
});

it("finishes the current batch, and no other, when the workers stop", async () => {
  const gate = Promise.withResolvers<void>();
  const { runner, queue, captureException } = setup(500, () => gate.promise);
  await runner.start();
  await vi.advanceTimersByTimeAsync(0);
  const stopped = runner.stop();
  gate.resolve();
  await stopped;
  expect(queue).toEqual({ due: 400, batches: 1 });
  expect(captureException).not.toHaveBeenCalled();
});

it("stops a direct run after the current batch when the workers stop", async () => {
  const gate = Promise.withResolvers<void>();
  const { runner, queue, captureException } = setup(500, () => gate.promise);
  const run = runner.run({ batchSize: 100 });
  const cancelled = expect(run).rejects.toBeInstanceOf(RequestCancelledError);
  const stopped = runner.stop();
  gate.resolve();
  await stopped;
  await cancelled;
  expect(queue).toEqual({ due: 400, batches: 1 });
  expect(captureException).not.toHaveBeenCalled();
});

it("starts no schedule when stopped before start", async () => {
  const { runner, queue, captureException } = setup(10);
  await runner.stop();
  await runner.start();
  await vi.advanceTimersByTimeAsync(2 * HOUR_MS);
  expect(queue).toEqual({ due: 10, batches: 0 });
  expect(captureException).not.toHaveBeenCalled();
});
