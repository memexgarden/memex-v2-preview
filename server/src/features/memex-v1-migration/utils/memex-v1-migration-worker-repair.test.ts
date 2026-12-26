import { Effect } from "effect";
import { afterEach, expect, it } from "vitest";
import { MEMEX_V1_FIREBASE_PROJECT_ID } from "./contracts";
import { projectMemexV1Snapshot } from "./projection";
import { MemexV1FirestoreSource } from "./source";
import { useAccessDatabase } from "./test-migration-access";
import type { TestMigrationBackend } from "./test-migration-backend";
import { newProcessingRequest } from "./test-migration-database-functions";
import { createMemexV1MigrationWorker } from "../../core/live/create-memex-v1-migration-worker";
import {
  createTestMigration,
  finishContentQueue,
  MISSING_IMAGE_URL,
  PNG,
  stopTestMigrationWorker,
  TEST_RUN_ID,
  TEST_USER_ID,
  VIDEO_CONTENT_ID,
  waitForQuietBackend,
  WEB_CONTENT_ID,
} from "./test-migration-worker";

useAccessDatabase();
afterEach(stopTestMigrationWorker);

const COMPLETED = { status: "completed", stage: "completed" };

function createWorker(run?: Parameters<typeof createTestMigration>[0]) {
  const { workerOptions, ...migration } = createTestMigration(run);
  const worker = createMemexV1MigrationWorker(workerOptions);
  return { ...migration, worker };
}

async function readProjection() {
  const source = new MemexV1FirestoreSource({
    projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
    getAccessToken: async () => "access",
  });
  return projectMemexV1Snapshot({
    snapshot: await source.readSnapshot("legacy"),
    destinationUserId: TEST_USER_ID,
  });
}

function annotationTexts(backend: TestMigrationBackend): string[] {
  return backend
    .rows("content_entities")
    .filter((row) => row.type === "annotation")
    .map((row) => (row.metadata as { text: string }).text)
    .sort();
}

it("imports missing parent pages and their annotations only for the reviewed plan", async () => {
  const { backend, worker } = createWorker(COMPLETED);
  const { annotations } = await readProjection();
  for (const annotation of annotations)
    backend.rows("content_processing_requests").push(
      newProcessingRequest({
        id: annotation.id,
        created_at: "2024-01-01T00:00:00.000Z",
        migration_run_id: TEST_RUN_ID,
        migration_item_id: annotation.id,
        migration_item_kind: "annotation",
        migration_error: `Could not resolve migrated content for annotation ${annotation.sourceId}`,
      }),
    );

  const plan = await Effect.runPromise(
    worker.repairMissingAnnotationParents(TEST_RUN_ID),
  );
  expect(plan).toMatchObject({
    dryRun: true,
    targetAnnotations: 4,
    uniqueParentContentItems: 2,
    parentContentAlreadyAvailable: 0,
    parentContentToImport: 2,
    contentTypes: { web: 1, youtube: 1 },
  });
  await expect(
    Effect.runPromise(
      worker.repairMissingAnnotationParents(TEST_RUN_ID, {
        dryRun: false,
        expectedPlanHash: "older plan",
      }),
    ),
  ).rejects.toThrow("Repair plan changed");
  expect(annotationTexts(backend)).toEqual([]);

  // The video cannot be saved, so its two annotations stay blocked.
  expect(
    await Effect.runPromise(
      worker.repairMissingAnnotationParents(TEST_RUN_ID, {
        dryRun: false,
        expectedPlanHash: plan.planHash,
      }),
    ),
  ).toMatchObject({
    parentContentImported: 1,
    parentContentFailed: 1,
    annotationsRetried: 2,
    annotationsSucceeded: 2,
    annotationsFailed: 0,
    annotationsBlockedByParent: 2,
  });
  expect(annotationTexts(backend)).toEqual(["Broken", "Note"]);
});

it("limits a missing-parent repair to the selected pages", async () => {
  const { backend, worker } = createWorker(COMPLETED);
  await expect(
    Effect.runPromise(
      worker.repairMissingAnnotationParents(TEST_RUN_ID, {
        parentContentIds: [],
      }),
    ),
  ).rejects.toThrow("Parent content selection must not be empty");

  const { annotations } = await readProjection();
  for (const annotation of annotations)
    backend.rows("content_processing_requests").push(
      newProcessingRequest({
        id: annotation.id,
        created_at: "2024-01-01T00:00:00.000Z",
        migration_run_id: TEST_RUN_ID,
        migration_item_id: annotation.id,
        migration_item_kind: "annotation",
        migration_error: `Could not resolve migrated content for annotation ${annotation.sourceId}`,
      }),
    );
  expect(
    await Effect.runPromise(
      worker.repairMissingAnnotationParents(TEST_RUN_ID, {
        parentContentIds: [VIDEO_CONTENT_ID],
      }),
    ),
  ).toMatchObject({ targetAnnotations: 2, contentTypes: { youtube: 1 } });
});

it("repairs annotations with images and deletes the empty V1 annotations", async () => {
  const { backend, worker } = createWorker(COMPLETED);
  finishContentQueue(backend);
  const { skippedAnnotationIds } = await readProjection();
  const [empty] = skippedAnnotationIds;
  const emptyIds = [empty.annotationId, empty.selectorId];
  for (const id of emptyIds) {
    backend.rows("content_entities").push({
      id,
      type: id === empty.annotationId ? "annotation" : "selector",
      metadata: { text: "" },
      user_id: TEST_USER_ID,
    });
    backend
      .rows("user_content_entities")
      .push({ id, user_id: TEST_USER_ID, content_id: id });
  }
  const isOwned = (id: unknown) =>
    backend.rows("user_content_entities").some((row) => row.content_id === id);

  expect(
    await Effect.runPromise(
      worker.repairImportedAnnotations(TEST_RUN_ID, { dryRun: true }),
    ),
  ).toMatchObject({
    projected: 3,
    notYetImported: 3,
    images: 3,
    screenshotSelectors: 1,
    missingParents: 0,
  });

  // An image-only repair leaves the empty annotation.
  expect(
    await Effect.runPromise(
      worker.repairImportedAnnotations(TEST_RUN_ID, { imagesOnly: true }),
    ),
  ).toMatchObject({ repaired: 3, deletedEmpty: 0 });
  expect(emptyIds.every(isOwned)).toBe(true);
  expect(annotationTexts(backend)).toEqual([
    "",
    "Broken",
    "Drawing",
    "Shot0:42",
  ]);

  await waitForQuietBackend(backend);
  backend.routes.set(MISSING_IMAGE_URL, () => ({
    body: PNG,
    type: "image/png",
  }));
  expect(
    await Effect.runPromise(worker.repairImportedAnnotations(TEST_RUN_ID)),
  ).toMatchObject({
    repaired: 3,
    deletedEmpty: 1,
    retries: 0,
  });
  expect(emptyIds.some(isOwned)).toBe(false);
  const broken = backend
    .rows("content_entities")
    .find((row) => (row.metadata as { text?: string }).text === "Broken");
  const targets = backend
    .rows("content_entities_relationships")
    .filter((row) => row.source_id === broken?.id)
    .map((row) => row.target_id);
  expect(targets).toContain(WEB_CONTENT_ID);
  expect(
    backend
      .rows("content_entities")
      .filter((row) => row.type === "image" && targets.includes(row.id)),
  ).toHaveLength(1);
});
