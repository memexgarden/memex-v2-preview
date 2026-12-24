import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Effect } from "effect";
import {
  createTestMentionWorld,
  type TestMentionWorld,
} from "./test-twitter-mention-world";
import { attachTargetTweetContentEntityToUserWithRetry } from "./twitter-mention-library-entries";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function attach(world: TestMentionWorld, signal?: AbortSignal) {
  const settled = Effect.runPromise(
    attachTargetTweetContentEntityToUserWithRetry({
      deps: world.deps,
      userId: "user-1",
      contentEntityId: "content-1",
    }),
    { signal },
  ).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  return { settled };
}

it("saves the library entry again after a short wait", async () => {
  const world = createTestMentionWorld();
  world.options.libraryFailures = 1;
  const { settled } = attach(world);

  await vi.advanceTimersByTimeAsync(99);
  expect(world.libraryAttempts).toBe(1);
  await vi.advanceTimersByTimeAsync(1);

  expect(await settled).toEqual({
    value: { libraryId: world.library[0]!.id },
  });
  expect(world.libraryAttempts).toBe(2);
});

it("fails with the last error after 15 seconds", async () => {
  const world = createTestMentionWorld();
  world.options.libraryFailures = Number.POSITIVE_INFINITY;
  const { settled } = attach(world);

  await vi.advanceTimersByTimeAsync(15_000);

  expect(await settled).toEqual({ error: new Error("library save failed") });
  expect(world.libraryAttempts).toBe(150);
});

it("stops the wait and the later saves with its caller", async () => {
  const world = createTestMentionWorld();
  world.options.libraryFailures = Number.POSITIVE_INFINITY;
  const caller = new AbortController();
  const { settled } = attach(world, caller.signal);
  await vi.advanceTimersByTimeAsync(50);

  caller.abort();

  expect(await settled).toHaveProperty("error");
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(world.libraryAttempts).toBe(1);
});
