import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { queueLibrary } from "./test-migration-library";
import { stopTestMigrationWorker } from "./test-migration-worker";

afterEach(async () => {
  await stopTestMigrationWorker();
  vi.unstubAllGlobals();
});

it("saves each page again that it counts as retryable", async () => {
  const library = await queueLibrary({
    stackBackend: await createTestBackend(),
    pages: 2,
  });
  library.refuseDownloads();
  await Effect.runPromise(library.run());
  expect(await library.status()).toEqual({ status: "completed", failed: 2 });

  expect(await Effect.runPromise(library.retryFailedPages())).toMatchObject({
    retryableContent: 2,
    succeeded: 0,
    failed: 2,
  });
  expect(await Effect.runPromise(library.storedUrls())).toEqual([]);

  library.allowDownloads();
  expect(await Effect.runPromise(library.retryFailedPages())).toMatchObject({
    retryableContent: 2,
    succeeded: 2,
    failed: 0,
    verifiedLibraryRows: 2,
    remainingFailureMessages: {},
  });
  expect(await Effect.runPromise(library.storedUrls())).toEqual(library.urls);
}, 60_000);
