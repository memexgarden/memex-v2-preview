import { Effect, Fiber } from "effect";
import { afterEach, expect, it } from "vitest";
import { createMemexV1MigrationWorker } from "../../core/live/create-memex-v1-migration-worker";
import { useAccessDatabase } from "./test-migration-access";
import type { TestMigrationBackend } from "./test-migration-backend";
import { newProcessingRequest } from "./test-migration-database-functions";
import {
  createTestMigration,
  finishContentQueue,
  PDF_CONTENT_ID,
  RUN_STOPPED_LOG,
  stopTestMigrationWorker,
  TEST_RUN_ID,
  TEST_USER_ID,
  VIDEO_CONTENT_ID,
  WEB_CONTENT_ID,
} from "./test-migration-worker";

useAccessDatabase();
afterEach(stopTestMigrationWorker);

const QUEUED = { status: "queued", stage: "queued" };
const FIRESTORE_URL = "https://firestore.googleapis.com/";

function setUp(run: Parameters<typeof createTestMigration>[0] = QUEUED) {
  const { workerOptions, ...migration } = createTestMigration(run);
  const importRun = (recovering = false) =>
    createMemexV1MigrationWorker(workerOptions).importRun(TEST_RUN_ID, {
      recovering,
    });
  return { ...migration, importRun };
}

/** A page row as an earlier start of the run left it. */
function addPageRow(
  backend: TestMigrationBackend,
  contentId: string,
  values: Record<string, unknown> = {},
) {
  const row = newProcessingRequest({
    created_at: "2024-01-01T00:00:00.000Z",
    parent_request_id: null,
    user_id: TEST_USER_ID,
    source: "memex-v1-migration",
    migration_run_id: TEST_RUN_ID,
    migration_item_id: contentId,
    migration_item_kind: "content",
    overall_status: "queued",
    fetch_status: "pending",
    fetch_attempts: 0,
    ...values,
  });
  backend.rows("content_processing_requests").push(row);
  return row;
}

function savedPages(backend: TestMigrationBackend) {
  return backend
    .rows("content_processing_requests")
    .filter((row) => row.migration_item_kind === "content")
    .map((row) => row.migration_item_id);
}

it("saves the whole library in one call and reports the items that failed", async () => {
  const { backend, run, importRun } = setUp();

  expect(await Effect.runPromise(importRun())).toBe("completed");

  expect(savedPages(backend)).toEqual([
    WEB_CONTENT_ID,
    VIDEO_CONTENT_ID,
    PDF_CONTENT_ID,
  ]);
  expect(run).toMatchObject({
    status: "completed",
    stage: "completed",
    failed_at: null,
    failure_metadata: {
      projected_counts: { content: 4, tags: 3, annotations: 4 },
      // The call waits for the processing that its saves started.
      items_still_processing: { total: 0 },
    },
  });
  const metadata = run.failure_metadata as {
    item_failures: { by_kind: Record<string, number> };
  };
  // The fixture has no transcript provider, so the video cannot be saved.
  expect(metadata.item_failures.by_kind.content).toBeGreaterThanOrEqual(1);
  const library = backend.rows("user_content_entities");
  expect(library.map((row) => row.content_id)).toContain(WEB_CONTENT_ID);
  expect(library.every((row) => row.user_id === TEST_USER_ID)).toBe(true);
});

it("continues after the saved pages and imports tags, annotations and images", async () => {
  const { backend, run, captured, importRun } = setUp({
    status: "running",
    stage: "v1_annotations",
  });
  for (const id of [WEB_CONTENT_ID, VIDEO_CONTENT_ID, PDF_CONTENT_ID])
    addPageRow(backend, id);
  finishContentQueue(backend);

  expect(await Effect.runPromise(importRun(true))).toBe("completed");

  expect(savedPages(backend)).toHaveLength(3);
  expect(run).toMatchObject({ status: "completed", consecutive_failures: 0 });
  const tags = backend.rows("user_tags");
  expect(tags.map((tag) => tag.name).sort()).toEqual(["Reading", "Research"]);
  const tagIds = new Map(tags.map(({ name, id }) => [name, id]));
  const tagged = backend
    .rows("user_content_entity_tags")
    .map((row) => [row.content_entity_id, row.tag_id]);
  expect(tagged).toContainEqual([WEB_CONTENT_ID, tagIds.get("Research")]);
  expect(tagged).toContainEqual([VIDEO_CONTENT_ID, tagIds.get("Reading")]);
  const annotations = backend
    .rows("content_entities")
    .filter((row) => row.type === "annotation");
  expect(
    annotations.map((row) => (row.metadata as { text: string }).text).sort(),
  ).toEqual(["Broken", "Drawing", "Note", "Shot0:42"]);
  const highlight = annotations.find(
    (row) => (row.metadata as { text: string }).text === "Note",
  );
  expect(tagged).toContainEqual([highlight?.id, tagIds.get("Research")]);
  const selectors = backend
    .rows("content_entities")
    .filter((row) => row.type === "selector")
    .map((row) => row.metadata);
  expect(selectors).toContainEqual(
    expect.objectContaining({ quote: "Highlight", start: 1, end: 10 }),
  );
  expect(selectors).toContainEqual(
    expect.objectContaining({
      selector_type: "video_screenshot",
      start_time: 42,
    }),
  );
  expect(captured).toContainEqual({
    message: "V1 annotation image imageMissing download failed (404)",
    context: "memex-v1-migration.item",
  });
});

it("saves a page again whose processing a stop interrupted", async () => {
  const { backend, importRun } = setUp({ status: "running" });
  const interrupted = addPageRow(backend, WEB_CONTENT_ID, {
    overall_status: "running",
    fetch_status: "completed",
    enrichment_status: "running",
    indexing_status: "pending",
    content_entity_id: WEB_CONTENT_ID,
  });
  Object.assign(backend.rows("user_data_migration_runs")[0], {
    stage: "v1_content_processing",
  });

  expect(await Effect.runPromise(importRun(true))).toBe("completed");

  expect(
    backend
      .rows("content_processing_requests")
      .filter((row) => row.migration_item_id === WEB_CONTENT_ID),
  ).toMatchObject([
    { id: interrupted.id },
    { parent_request_id: interrupted.id, migration_error: null },
  ]);
});

it("fails the run after short retries and continues when the user retries", async () => {
  const { backend, run, captured, importRun } = setUp();
  let reads = 0;
  backend.routes.set(FIRESTORE_URL, () => {
    reads += 1;
    return { status: 503, body: "{}" };
  });

  expect(await Effect.runPromise(importRun())).toBe("failed");
  const collectionsPerRead = 9;
  expect(reads).toBe(3 * collectionsPerRead);
  expect(run).toMatchObject({
    status: "failed",
    stage: "failed",
    failed_at: expect.any(String),
    failure_code: "V1_MIGRATION_FAILED",
    failure_metadata: { support_message: expect.stringContaining("(503)") },
  });
  expect(captured).toMatchObject([
    { context: "memex-v1-migration.worker-run" },
  ]);

  // Only a request of the user restarts a failed run.
  expect(await Effect.runPromise(importRun(true))).toBe("skipped");
  backend.routes.delete(FIRESTORE_URL);
  expect(await Effect.runPromise(importRun())).toBe("completed");
  expect(run).toMatchObject({ status: "completed", failed_at: null });
});

it("stops without another write when the run is paused, and leaves it paused", async () => {
  const { backend, run, captured, logs, importRun } = setUp();
  backend.routes.set(FIRESTORE_URL, () => {
    run.stage = "paused";
    return { body: "{}" };
  });

  expect(await Effect.runPromise(importRun())).toBe("stopped");
  expect(run).toMatchObject({ status: "running", stage: "paused" });
  expect(backend.rows("content_processing_requests")).toEqual([]);
  expect(captured).toEqual([]);
  expect(logs).toEqual([expect.stringContaining(RUN_STOPPED_LOG)]);

  expect(await Effect.runPromise(importRun())).toBe("skipped");
});

it("leaves an interrupted run unfinished", async () => {
  const { backend, run, captured, importRun } = setUp();
  let reached = () => {};
  const reading = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  backend.routes.set(FIRESTORE_URL, async () => {
    reached();
    await released;
    return { body: "{}" };
  });

  const fiber = Effect.runFork(importRun());
  await reading;
  await Effect.runPromise(Fiber.interrupt(fiber));
  release();

  expect(run).toMatchObject({
    status: "running",
    stage: "v1_source_read",
    failed_at: null,
  });
  expect(captured).toEqual([]);
});

it("ends a run that restarts again and again without progress", async () => {
  const { backend, run, importRun } = setUp({
    status: "running",
    stage: "v1_source_read",
    consecutive_failures: 10,
  });

  expect(await Effect.runPromise(importRun(true))).toBe("failed");
  expect(run).toMatchObject({ status: "failed" });
  expect(backend.requests.some(({ url }) => url.includes("firestore"))).toBe(
    false,
  );
});
