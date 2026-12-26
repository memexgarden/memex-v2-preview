import { Effect } from "effect";
import { afterEach, expect, it } from "vitest";
import { createMemexV1MigrationWorker } from "../../core/live/create-memex-v1-migration-worker";
import { useAccessDatabase } from "./test-migration-access";
import {
  createTestMigration,
  PDF_CONTENT_ID,
  stopTestMigrationWorker,
  TEST_RUN_ID,
  TEST_USER_ID,
  VIDEO_CONTENT_ID,
  waitForQuietBackend,
  WEB_CONTENT_ID,
} from "./test-migration-worker";

useAccessDatabase();
afterEach(stopTestMigrationWorker);

const VIDEO_FAILURE =
  "Couldn't save this video right now. Please try again later.";

function createWorker(run?: Parameters<typeof createTestMigration>[0]) {
  const { workerOptions, ...migration } = createTestMigration(run);
  const worker = createMemexV1MigrationWorker(workerOptions);
  return { ...migration, worker };
}

it("processes the oldest pending pages first and leaves out the attempted ones", async () => {
  const { backend, worker } = createWorker();

  expect(
    await Effect.runPromise(
      worker.runFocusedPendingContentItems(TEST_RUN_ID, 2),
    ),
  ).toMatchObject({
    requestedLimit: 2,
    selected: 2,
    succeeded: 1,
    failed: 1,
    contentTypes: { web: 1, youtube: 1 },
    failures: [{ contentId: VIDEO_CONTENT_ID, message: VIDEO_FAILURE }],
  });
  const requests = backend.rows("content_processing_requests");
  expect(
    requests.map((row) => [row.migration_item_id, row.migration_error]),
  ).toEqual([
    [WEB_CONTENT_ID, null],
    [VIDEO_CONTENT_ID, VIDEO_FAILURE],
  ]);
  expect(
    backend.rows("user_content_entities").map((row) => row.content_id),
  ).toEqual([WEB_CONTENT_ID]);

  expect(
    await Effect.runPromise(
      worker.runFocusedPendingContentItems(TEST_RUN_ID, 300, {
        excludeAttemptedSince: "2020-01-01T00:00:00.000Z",
      }),
    ),
  ).toMatchObject({
    excludedPreviouslyAttempted: 2,
    selected: 1,
    succeeded: 1,
    contentTypes: { pdf: 1 },
  });
  await expect(
    Effect.runPromise(
      worker.runFocusedPendingContentItems(TEST_RUN_ID, 1, {
        excludeAttemptedSince: "yesterday",
      }),
    ),
  ).rejects.toThrow("excludeAttemptedSince must be an ISO timestamp");
});

it("imports a stored PDF from its V1 upload", async () => {
  const { backend, worker } = createWorker();

  expect(
    await Effect.runPromise(
      worker.migrateStoredPdfContent(TEST_RUN_ID, { dryRun: true }),
    ),
  ).toEqual({
    runId: TEST_RUN_ID,
    dryRun: true,
    projected: 1,
    selected: 1,
    succeeded: 0,
    failed: 0,
    failures: [],
  });
  expect(backend.rows("content_processing_requests")).toEqual([]);

  expect(
    await Effect.runPromise(worker.migrateStoredPdfContent(TEST_RUN_ID)),
  ).toMatchObject({
    dryRun: false,
    selected: 1,
    succeeded: 1,
    failed: 0,
  });
  expect(backend.rows("content_processing_requests")).toMatchObject([
    {
      migration_item_id: PDF_CONTENT_ID,
      migration_error: null,
      result_payload: {
        resolvedContentId: PDF_CONTENT_ID,
        pdfIngestion: { initialized: true },
      },
    },
  ]);
  const uploads = `/storage/object/pdf-assets/pending/${TEST_USER_ID}/`;
  expect(
    backend.requests.filter(
      ({ method, url }) => method === "POST" && url.includes(uploads),
    ),
  ).toHaveLength(1);
});

it("retries the failed pages of the requested content type", async () => {
  const { backend, worker } = createWorker();
  await Effect.runPromise(worker.runFocusedPendingContentItems(TEST_RUN_ID, 3));
  await waitForQuietBackend(backend);
  const requests = backend.rows("content_processing_requests");
  for (const row of requests)
    Object.assign(row, {
      overall_status: "failed",
      migration_completed_at: null,
      migration_error: "canceling statement due to lock timeout",
    });

  expect(
    await Effect.runPromise(
      worker.retryFailedContentItems(TEST_RUN_ID, {
        dryRun: true,
        includeItems: true,
      }),
    ),
  ).toMatchObject({
    dryRun: true,
    recordedFailures: 3,
    retryableContent: 3,
    items: [
      { contentId: WEB_CONTENT_ID },
      { contentId: VIDEO_CONTENT_ID },
      { contentId: PDF_CONTENT_ID },
    ],
  });

  expect(
    await Effect.runPromise(
      worker.retryFailedContentItems(TEST_RUN_ID, {
        contentTypes: ["web"],
      }),
    ),
  ).toMatchObject({
    retryableContent: 1,
    succeeded: 1,
    failed: 0,
    verifiedLibraryRows: 1,
    remainingFailureMessages: { "canceling statement due to lock timeout": 2 },
  });
  // A retry adds a request that names the failed one as its parent.
  const failed = requests.find(
    (row) => row.migration_item_id === WEB_CONTENT_ID,
  );
  expect(requests).toContainEqual(
    expect.objectContaining({
      parent_request_id: failed?.id,
      migration_item_id: WEB_CONTENT_ID,
      migration_error: null,
    }),
  );
  const tag = backend.rows("user_tags").find(({ name }) => name === "Research");
  expect(backend.rows("user_content_entity_tags")).toMatchObject([
    { content_entity_id: WEB_CONTENT_ID, tag_id: tag?.id },
  ]);
});

it("refuses an operation that does not fit the state of the run", async () => {
  const { backend, worker } = createWorker({ stage: "v1_tags" });
  const operations: Array<[() => Promise<unknown>, string]> = [
    [
      () => Effect.runPromise(worker.retryFailedContentItems(TEST_RUN_ID)),
      "requires a paused migration",
    ],
    [
      () => Effect.runPromise(worker.migrateStoredPdfContent(TEST_RUN_ID)),
      "requires a paused, item-failed, or completed migration",
    ],
    [
      () =>
        Effect.runPromise(worker.runFocusedPendingContentItems(TEST_RUN_ID)),
      "requires a paused or item-failed migration",
    ],
    [
      () =>
        Effect.runPromise(worker.runRepresentativeContentSample(TEST_RUN_ID)),
      "Sample migration requires a terminal migration run",
    ],
    [
      () =>
        Effect.runPromise(worker.repairMissingAnnotationParents(TEST_RUN_ID)),
      "requires a completed migration run",
    ],
  ];
  for (const [operation, message] of operations)
    await expect(operation()).rejects.toThrow(message);
  expect(backend.rows("content_processing_requests")).toEqual([]);
});

it("imports one page of each type with an annotation as a sample", async () => {
  const { backend, worker } = createWorker({
    status: "completed",
    stage: "completed",
  });

  const sample = await Effect.runPromise(
    worker.runRepresentativeContentSample(TEST_RUN_ID),
  );

  expect(sample.availableContentTypes).toEqual(["pdf", "web", "youtube"]);
  expect(sample.importedContent).toMatchObject([
    { sourceContentType: "pdf", contentId: PDF_CONTENT_ID },
    {
      sourceContentType: "web",
      contentId: WEB_CONTENT_ID,
      importedTagCount: 1,
    },
  ]);
  expect(sample.failedContent).toMatchObject([
    { sourceContentType: "youtube", message: VIDEO_FAILURE },
  ]);
  expect(sample.annotationFailure).toBeNull();
  expect(sample.annotation).toMatchObject({
    sourceId: "highlight",
    parentContentId: WEB_CONTENT_ID,
    hasComment: true,
    hasHighlight: true,
    annotationHasReferenceBlock: true,
    annotationContainsRawHtml: false,
    annotationReferencesSelector: true,
    selectorReferencesParent: true,
    selectorHasFormattedContent: true,
  });
  expect(backend.rows("content_entities")).toContainEqual(
    expect.objectContaining({
      id: sample.annotation?.annotationId,
      type: "annotation",
    }),
  );
});
