import { afterEach, expect, it, vi } from "vitest";
import { createMemexV1MigrationWorker } from "../../core/live/create-memex-v1-migration-worker";
import {
  createTestMigration,
  finishContentQueue,
  LEASE_LOST_LOG,
  PDF_CONTENT_ID,
  stopTestMigrationWorker,
  TEST_USER_ID,
  VIDEO_CONTENT_ID,
  waitForQuietBackend,
  WEB_CONTENT_ID,
} from "./test-migration-worker";

afterEach(async () => {
  vi.useRealTimers();
  await stopTestMigrationWorker();
});

const QUEUED = { status: "queued", stage: "queued" };

function createWorker(run?: Parameters<typeof createTestMigration>[0]) {
  const { workerOptions, ...migration } = createTestMigration(run);
  const worker = createMemexV1MigrationWorker(workerOptions);
  return { ...migration, worker };
}

it("stages every page once and waits for the content queue", async () => {
  const { backend, worker, run } = createWorker(QUEUED);

  expect(await worker.runBatch(1)).toEqual({
    claimed: 1,
    advanced: 1,
    failed: 0,
  });

  expect(run).toMatchObject({
    status: "running",
    stage: "v1_content_processing",
    lease_owner: null,
    lease_expires_at: null,
  });
  const requests = backend.rows("content_processing_requests");
  expect(
    requests.map((row) => [row.migration_item_kind, row.content_type]),
  ).toEqual([
    ["content", "web"],
    ["content", "youtube"],
    ["content", "pdf"],
  ]);
  expect(requests.every((row) => row.overall_status === "queued")).toBe(true);
  expect(requests[0].original_payload).toMatchObject({
    data: { title: "Memex", html: expect.stringContaining("<h1>Memex</h1>") },
  });

  // The queue still has pages, so the next pass only defers the run again.
  run.next_attempt_at = null;
  backend.requests.length = 0;
  expect(await worker.runBatch(1)).toMatchObject({ advanced: 1, failed: 0 });
  expect(run.stage).toBe("v1_content_processing");
  expect(backend.requests.some(({ url }) => url.includes("firestore"))).toBe(
    false,
  );
});

it("saves tags, annotations and images, then completes with the failed items", async () => {
  const { backend, worker, run, captured } = createWorker(QUEUED);
  await worker.runBatch(1);
  finishContentQueue(backend);
  run.next_attempt_at = null;

  // The saved annotations still index, so the run waits for one more pass.
  expect(await worker.runBatch(1)).toEqual({
    claimed: 1,
    advanced: 0,
    failed: 0,
  });
  expect(run).toMatchObject({ stage: "retry_wait", lease_owner: null });

  const tags = backend.rows("user_tags");
  expect(tags.map((tag) => tag.name)).toEqual(["Research", "Reading"]);
  const tagged = backend
    .rows("user_content_entity_tags")
    .map((row) => [row.content_entity_id, row.tag_id]);
  expect(tagged).toContainEqual([WEB_CONTENT_ID, tags[0].id]);
  expect(tagged).toContainEqual([VIDEO_CONTENT_ID, tags[1].id]);

  const annotations = backend
    .rows("content_entities")
    .filter((row) => row.type === "annotation");
  expect(
    annotations.map((row) => (row.metadata as { text: string }).text).sort(),
  ).toEqual(["Broken", "Drawing", "Note", "Shot0:42"]);
  const highlight = annotations.find(
    (row) => (row.metadata as { text: string }).text === "Note",
  );
  expect(tagged).toContainEqual([highlight?.id, tags[0].id]);
  const selectors = backend
    .rows("content_entities")
    .filter((row) => row.type === "selector")
    .map((row) => row.metadata as Record<string, unknown>);
  expect(selectors).toContainEqual(
    expect.objectContaining({ quote: "Highlight", start: 1, end: 10 }),
  );
  expect(selectors).toContainEqual(
    expect.objectContaining({
      selector_type: "video_screenshot",
      start_time: 42,
    }),
  );
  expect(captured).toEqual([
    {
      message: "V1 annotation image imageMissing download failed (404)",
      context: "memex-v1-migration.item",
    },
  ]);

  const isIndexing = () =>
    backend
      .rows("content_processing_requests")
      .some(
        (row) => row.migration_item_kind && row.overall_status === "running",
      );
  await vi.waitFor(() => expect(isIndexing()).toBe(false), 10_000);
  await waitForQuietBackend(backend);
  for (const row of backend.rows("content_processing_requests"))
    Object.assign(
      row,
      row.migration_item_id === PDF_CONTENT_ID
        ? { overall_status: "failed", migration_error: "Upload is gone" }
        : {
            overall_status: "completed",
            migration_error: null,
            migration_completed_at: new Date().toISOString(),
          },
    );
  run.next_attempt_at = null;
  expect(await worker.runBatch(1)).toEqual({
    claimed: 1,
    advanced: 1,
    failed: 0,
  });
  expect(run).toMatchObject({
    status: "completed",
    stage: "completed",
    lease_owner: null,
    failure_metadata: {
      projected_counts: { content: 4, tags: 3, annotations: 4 },
      item_failures: { total: 1, by_kind: { content: 1 } },
    },
  });
  expect(
    backend
      .rows("user_content_entities")
      .every((row) => row.user_id === TEST_USER_ID),
  ).toBe(true);
});

it("backs off after a failed source read and stops the run at the tenth failure", async () => {
  const { backend, worker, run, captured } = createWorker(QUEUED);
  backend.routes.set("https://firestore.googleapis.com/", () => ({
    status: 503,
    body: "{}",
  }));

  expect(await worker.runBatch(1)).toEqual({
    claimed: 1,
    advanced: 0,
    failed: 1,
  });
  expect(run).toMatchObject({
    status: "running",
    stage: "retry_wait",
    consecutive_failures: 1,
    failure_code: "V1_MIGRATION_RETRY",
    lease_owner: null,
  });
  expect(Date.parse(String(run.next_attempt_at))).toBeGreaterThan(Date.now());
  expect(captured).toMatchObject([
    { context: "memex-v1-migration.worker-run" },
  ]);

  Object.assign(run, { next_attempt_at: null, consecutive_failures: 9 });
  await worker.runBatch(1);
  expect(run).toMatchObject({
    status: "failed",
    stage: "failed",
    consecutive_failures: 10,
    failure_code: "V1_MIGRATION_FAILED",
  });
});

it("stops without another write when the run is paused", async () => {
  const { backend, worker, run, captured, logs } = createWorker(QUEUED);
  backend.routes.set("https://firestore.googleapis.com/", () => {
    run.stage = "paused";
    return { body: "{}" };
  });

  expect(await worker.runBatch(1)).toEqual({
    claimed: 1,
    advanced: 0,
    failed: 0,
  });
  expect(run).toMatchObject({ stage: "paused", consecutive_failures: 0 });
  expect(backend.rows("content_processing_requests")).toEqual([]);
  expect(captured).toEqual([]);
  expect(logs).toEqual([expect.stringContaining(LEASE_LOST_LOG)]);
});

it("stops when the heartbeat finds that another worker has the lease", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { backend, worker, run, captured, logs } = createWorker(QUEUED);
  let taken = false;
  backend.routes.set("https://firestore.googleapis.com/", async () => {
    if (!taken) {
      taken = true;
      run.lease_owner = "another-worker";
      await vi.advanceTimersByTimeAsync(30_000);
    }
    return { body: "{}" };
  });

  expect(await worker.runBatch(1)).toEqual({
    claimed: 1,
    advanced: 0,
    failed: 0,
  });
  expect(run).toMatchObject({
    stage: "v1_source_read",
    lease_owner: "another-worker",
    consecutive_failures: 0,
  });
  expect(captured).toEqual([]);
  expect(logs).toEqual([expect.stringContaining(LEASE_LOST_LOG)]);
});
