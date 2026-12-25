/** Imports that are older than the recovery window, on the real database. */
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { createSaveContentBulkImportRunner } from "../../background-workers/workers/runners/save-content-bulk-import";
import { createTestBackend } from "../../core/tests/api";
import { hoursAgo, setUpOldRequests } from "../../core/tests/test-old-requests";
import { OLD_ITEM_LIMIT } from "../../core/utils/end-old-items";
import {
  SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
  SAVE_CONTENT_BULK_IMPORT_SOURCE,
} from "../../page-interactions/types";
import { SaveContentBulkImportStorage } from "../storage/save-content-bulk-import-storage";
import { SaveContentBulkImportWorkerLogic } from "./save-content-bulk-import-worker-logic";

const itemMessage =
  "The import stopped before it saved this item. Import the item again to retry.";
const importMessage =
  "This import stopped before it finished. Import the missing items again.";

async function setUp() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const requests = await setUpOldRequests(backend);
  const { addRequest, deps, own } = requests;

  class OwnImportsStorage extends SaveContentBulkImportStorage {
    override listUnfinishedImports(updatedSince: string) {
      return super
        .listUnfinishedImports(updatedSince)
        .pipe(Effect.map((ids) => own(ids, (id) => id)));
    }
    override listOldItems(
      params: Parameters<SaveContentBulkImportStorage["listOldItems"]>[0],
    ) {
      return super
        .listOldItems(params)
        .pipe(Effect.map((rows) => own(rows, ({ id }) => id)));
    }
    override listOldImports(
      params: Parameters<SaveContentBulkImportStorage["listOldImports"]>[0],
    ) {
      return super
        .listOldImports(params)
        .pipe(Effect.map((ids) => own(ids, (id) => id)));
    }
  }
  const resumed: string[] = [];
  const runner = createSaveContentBulkImportRunner({
    consoleLike: { log() {}, warn() {}, error() {} },
    createLogic: (concurrency) =>
      new SaveContentBulkImportWorkerLogic({
        concurrency,
        functionDeps: deps,
        storage: new OwnImportsStorage({ db: deps.db }),
        service: {
          saveItem: ({ itemRequestId }) =>
            Effect.sync(() => {
              resumed.push(itemRequestId);
              return { started: true, failed: false };
            }),
        },
      }),
  });
  onTestFinished(() => runner.stop());
  return {
    ...requests,
    backend,
    resumed,
    start: () => runner.start(),
    addImport: (hours: number) =>
      addRequest({
        source: SAVE_CONTENT_BULK_IMPORT_SOURCE,
        updated_at: hoursAgo(hours),
      }),
    addItem: (
      parentRequestId: string,
      hours: number,
      values: Parameters<typeof addRequest>[0] = {},
    ) =>
      addRequest({
        source: SAVE_CONTENT_BULK_IMPORT_ITEM_SOURCE,
        parent_request_id: parentRequestId,
        updated_at: hoursAgo(hours),
        overall_status: "queued",
        fetch_status: "pending",
        ...values,
      }),
  };
}

const saved = { overall_status: "completed", fetch_status: "completed" };

test("an old import ends as failed with its unfinished items", async () => {
  const { addImport, addItem, read, resumed, start } = await setUp();
  const parent = await addImport(25);
  const queued = await addItem(parent, 26);
  const running = await addItem(parent, 25, {
    overall_status: "running",
    fetch_status: "running",
  });
  const done = await addItem(parent, 25, saved);

  await start();

  for (const id of [queued, running]) {
    expect(await read(id)).toMatchObject({
      overall_status: "failed",
      fetch_status: "failed",
      last_error_message: itemMessage,
    });
  }
  expect(await read(done)).toMatchObject(saved);
  expect(await read(parent)).toMatchObject({
    overall_status: "failed",
    last_error_message: importMessage,
  });
  expect(resumed).toEqual([]);
});

test("an old item does not touch a newer save of its page", async () => {
  const { addImport, addItem, addRequest, backend, read, start, user } =
    await setUp();
  const page = {
    original_payload: {
      data: { type: "web", url: "https://en.wikipedia.org/wiki/Sourdough" },
    },
  };
  const item = await addItem(await addImport(25), 25, page);
  const newer = await addRequest({ ...page, ...saved });
  const before = await read(newer);

  await start();

  expect(await read(item)).toMatchObject({ overall_status: "failed" });
  expect(await read(newer)).toEqual(before);
  const links = await new PageInteractionsStorage({
    storage: backend.serviceClient,
  }).listFailedUrlInboxEntries(user.id);
  expect(links).toEqual([]);
});

test("an import with a recent item resumes, also its old items", async () => {
  const { addImport, addItem, read, resumed, start } = await setUp();
  const parent = await addImport(25);
  const old = await addItem(parent, 25);
  const recent = await addItem(parent, 1);
  const before = await Promise.all([parent, old].map(read));

  await start();

  await expect.poll(() => resumed.toSorted()).toEqual([old, recent].toSorted());
  expect(await Promise.all([parent, old].map(read))).toEqual(before);
});

test("an old item that the save service works on keeps its import open", async () => {
  const { addImport, addItem, otherProcess, read, start } = await setUp();
  const parent = await addImport(25);
  const live = await addItem(parent, 25);
  const free = await addItem(parent, 25);
  const before = await Promise.all([parent, live].map(read));

  await Effect.runPromise(
    otherProcess.hold(`content-processing:${live}`, Effect.promise(start)),
  );

  expect(await Promise.all([parent, live].map(read))).toEqual(before);
  expect(await read(free)).toMatchObject({ overall_status: "failed" });
});

test("an old import without an unfinished item also ends", async () => {
  const { addImport, addItem, read, start } = await setUp();
  const empty = await addImport(25);
  const finished = await addImport(25);
  await addItem(finished, 25, saved);

  await start();

  expect(await read(empty)).toMatchObject({
    overall_status: "failed",
    last_error_message: importMessage,
  });
  expect(await read(finished)).toMatchObject({
    overall_status: "completed",
    result_payload: { totalItems: 1, processedItems: 1, failedItems: 0 },
  });
});

test("an item that cannot be ended does not stop the others", async () => {
  const { addImport, addItem, onRequest, read, reported, start } =
    await setUp();
  const parents = [await addImport(25), await addImport(25)];
  const broken = await addItem(parents[0]!, 26);
  const next = await addItem(parents[1]!, 25);
  onRequest(async (request) => {
    if (request.startsWith("PATCH") && request.includes(broken))
      throw new TypeError("fetch failed");
  });

  await start();

  const statuses = await Promise.all([broken, next, ...parents].map(read));
  expect(statuses.map((row) => row.overall_status)).toEqual([
    "queued",
    "failed",
    "running",
    "failed",
  ]);
  expect(reported).toEqual([expect.stringContaining("fetch failed")]);
});

test("a start ends a limited number of imports, those with an old item first", async () => {
  const { addImport, addItem, read, start } = await setUp();
  const others = await Promise.all(
    Array.from({ length: OLD_ITEM_LIMIT }, () => addImport(26)),
  );
  const stopped = await addImport(25);
  await addItem(stopped, 25);

  await start();

  expect(await read(stopped)).toMatchObject({ overall_status: "failed" });
  const rows = await Promise.all(others.map(read));
  const open = rows.filter((row) => row.overall_status === "running");
  expect(open).toHaveLength(1);
});
