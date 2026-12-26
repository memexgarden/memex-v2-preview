import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { createSaveContentBulkImportRunner } from "~/features/background-workers/workers/runners/save-content-bulk-import";
import { attempt } from "~/features/core/utils/attempt";
import { createTestBackend } from "~/features/core/tests/api";
import { createTestTag } from "~/features/core/tests/test-app-paths";
import { setUpOldRequests } from "~/features/core/tests/test-old-requests";
import { saveContentEntityFunction } from "~/features/page-interactions/logic/save-content-entity-logic";
import { SaveContentBulkImportStorage } from "../storage/save-content-bulk-import-storage";
import { SaveContentBulkImportWorkerLogic } from "./save-content-bulk-import-worker-logic";

test("a restart resumes a saved note whose import progress was lost", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const first = await setUpOldRequests(backend);
  const next = await setUpOldRequests(backend);
  const tagId = await createTestTag(first.user, "arXiv");
  const id = randomUUID();
  const text = "https://arxiv.org/abs/2406.00693v2";
  const payload = {
    data: {
      id,
      type: "annotation",
      text,
      content: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      },
      tag_ids: [tagId],
    },
    skipEnrichmentScheduling: true,
  };
  const parentRequestId = await first.addRequest({
    source: "save-content-bulk-import",
    original_payload: { items: [payload] },
    overall_status: "running",
  });
  const item = await first.addRequest({
    source: "save-content-bulk-import-item",
    parent_request_id: parentRequestId,
    original_payload: payload,
    overall_status: "queued",
    fetch_status: "pending",
    fetch_attempts: 0,
  });
  const stored = async () =>
    (
      await backend.db.query(
        `select e.id, e.user_id, e.metadata->>'text' as text,
              u.id as membership, u.user_id as reader,
              t.tag_id, t.user_id as tag_owner
         from public.content_entities e
         left join public.user_content_entities u on u.content_id = e.id
         left join public.user_content_entity_tags t on t.content_entity_id = e.id
        where e.id = $1 or (e.metadata->>'text' = $2 and e.user_id = any($3))`,
        [id, text, [first.user.id, next.user.id]],
      )
    ).rows;

  const command = {
    action: "processQueuedSaveContentBulkImportItem" as const,
    processingRequestId: item,
    resume: false,
  };
  // A dead process cannot record the failure of its progress write either.
  let offline = false;
  first.onRequest(async (request) => {
    if (request.includes('"fetch_status":"completed"')) offline = true;
    if (offline) throw new TypeError("Save process disconnected");
  });
  await expect(
    saveContentEntityFunction(command, {
      ...first.deps,
      isServiceRequest: true,
    }),
  ).rejects.toThrow();
  expect(offline).toBe(true);
  const before = await stored();
  expect(before).toEqual([
    {
      id,
      text,
      user_id: first.user.id,
      reader: first.user.id,
      membership: expect.any(String),
      tag_id: tagId,
      tag_owner: first.user.id,
    },
  ]);
  const interrupted = await first.read(item);
  const parent = await first.read(parentRequestId);
  expect(parent.overall_status).toBe("running");
  expect(interrupted).toMatchObject({
    overall_status: "running",
    fetch_status: "running",
    fetch_attempts: 1,
  });
  await expect(
    saveContentEntityFunction(
      { ...command, resume: true },
      {
        ...next.deps,
        userId: next.user.id,
      },
    ),
  ).resolves.toMatchObject({ started: false });
  expect(await first.read(item)).toEqual(interrupted);
  expect(await first.read(parentRequestId)).toEqual(parent);
  expect(await stored()).toEqual(before);

  const worker = new SaveContentBulkImportWorkerLogic({
    concurrency: 1,
    storage: new SaveContentBulkImportStorage({ db: next.deps.db }),
    functionDeps: next.deps,
    service: {
      saveItem: ({ itemRequestId, resume }) =>
        attempt(() =>
          saveContentEntityFunction(
            {
              action: command.action,
              processingRequestId: itemRequestId,
              resume,
            },
            { ...next.deps, isServiceRequest: true },
          ),
        ).pipe(Effect.mapError((cause) => new Error("Save failed", { cause }))),
    },
  });
  const runner = createSaveContentBulkImportRunner({
    consoleLike: { log() {}, warn: console.warn, error: console.error },
    createLogic: () => ({
      // Startup must leave requests from other tests alone.
      listUnfinishedImports: () =>
        worker
          .listUnfinishedImports()
          .pipe(Effect.map((ids) => first.own(ids, (value) => value))),
      endOldImports: () => Effect.void,
      processImport: (call) => worker.processImport(call),
    }),
  });
  onTestFinished(() => runner.stop());
  await runner.start();
  await expect
    .poll(async () => (await first.read(parentRequestId)).overall_status, {
      timeout: 10_000,
    })
    .toBe("completed");
  expect(await first.read(item)).toMatchObject({
    fetch_status: "completed",
    fetch_attempts: 2,
    content_entity_id: id,
  });
  expect(await first.read(parentRequestId)).toMatchObject({
    overall_status: "completed",
    result_payload: {
      totalItems: 1,
      processedItems: 1,
      failedItems: 0,
      pendingItems: 0,
    },
  });
  expect(await stored()).toEqual(before);
  expect(await Effect.runPromise(worker.listUnfinishedImports())).not.toContain(
    parentRequestId,
  );
}, 60_000);
