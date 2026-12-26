import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { queueLibrary } from "./test-migration-library";
import { stopTestMigrationWorker } from "./test-migration-worker";

const RUN_CONCURRENCY = 20;
const SLOW_MACHINE_TIMEOUT_MS = 180_000;

afterEach(async () => {
  await stopTestMigrationWorker();
  vi.unstubAllGlobals();
});

it(
  "finishes the pages in progress at a stop and starts no other page",
  async () => {
    const library = await queueLibrary({
      stackBackend: await createTestBackend(),
      pages: RUN_CONCURRENCY + 2,
    });

    await library.runUntil("answer to POST", "content_entities");

    expect(await library.items("content")).toEqual({
      finished: RUN_CONCURRENCY,
      untouched: 2,
      total: RUN_CONCURRENCY + 2,
    });

    expect(await Effect.runPromise(library.run(true))).toBe("completed");
    // No page has a second request, so none was saved again.
    expect(await library.items("content")).toEqual({
      finished: RUN_CONCURRENCY + 2,
      untouched: 0,
      total: RUN_CONCURRENCY + 2,
    });
    expect(await library.status()).toEqual({ status: "completed", failed: 0 });
  },
  SLOW_MACHINE_TIMEOUT_MS,
);

it("stores the finished pages although another page is late", async () => {
  const library = await queueLibrary({
    stackBackend: await createTestBackend(),
    pages: 3,
    realLimits: true,
  });
  library.hang(0);

  const startedAt = Date.now();
  await library.runUntil("answer to POST", "content_entities");

  // The launcher kills the process 10 seconds after the stop signal.
  expect(Date.now() - startedAt).toBeLessThan(9_000);
  expect(await library.items("content")).toMatchObject({ finished: 2 });

  expect(await Effect.runPromise(library.run(true))).toBe("completed");
  expect(await library.items("content")).toMatchObject({ finished: 3 });
}, 30_000);

it(
  "finishes the annotations in progress at a stop",
  async () => {
    const library = await queueLibrary({
      stackBackend: await createTestBackend(),
      pages: 1,
      notes: 3,
    });

    await library.runUntil("answer to POST", "save_annotation", "Note 0");

    expect(await library.items("annotation")).toEqual({
      finished: 3,
      untouched: 0,
      total: 3,
    });
    expect(await Effect.runPromise(library.run(true))).toBe("completed");
    expect(await library.items("annotation")).toMatchObject({ total: 3 });
  },
  SLOW_MACHINE_TIMEOUT_MS,
);
